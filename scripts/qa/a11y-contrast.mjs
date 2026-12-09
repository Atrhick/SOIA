/**
 * Colour-contrast check (WCAG 1.4.3) of every sidebar page, for each QA role. LOCAL testing only.
 *
 * How to run:
 *   1. npx tsx scripts/qa/seed-qa-accounts.ts      (once: QA logins, written to .env.qa.local)
 *   2. npx playwright install chromium            (once per machine)
 *   3. Start the app (npm run dev), then:
 *        node scripts/qa/a11y-contrast.mjs [--base http://localhost:3000] [--out <file.json>] [--roles ADMIN,COACH]
 *      (--out defaults to a11y-contrast.json in the system temp folder; the path is printed at the end.)
 *      PW_EXE=<path to chrome or chrome-headless-shell> uses a browser you already have instead of step 2.
 *
 * For each role (admin, sub-admin, coach, ambassador, parent, service provider) it signs in, opens every link
 * in the sidebar (all sections), runs axe-core's color-contrast rule and writes the results per page to the
 * JSON file. Items axe cannot judge (text over gradients or images) are listed as "review", not as failures.
 * Exit code 1 when any page has a failure or fails to load. It only reads pages; it never clicks anything inside them.
 */
import { chromium } from 'playwright'
import { readFileSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { dirname, join, resolve } from 'path'
import { tmpdir } from 'os'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')
const require = createRequire(import.meta.url)
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const BASE = arg('base', process.env.QA_BASE_URL || 'http://localhost:3000').replace(/\/$/, '')
const OUT = resolve(arg('out', join(tmpdir(), 'a11y-contrast.json')))
const ROLES = arg('roles', 'ADMIN,SUBADMIN,COACH,AMBASSADOR,PARENT,PROVIDER').split(',').map((r) => r.trim().toUpperCase())

const env = Object.fromEntries(
  readFileSync(resolve(root, '.env.qa.local'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
)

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
  return { context, page }
}

/** Every same-site link in the sidebar, opening each collapsible section in turn. */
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

async function contrast(page) {
  await page.addScriptTag({ content: axeSource })
  return page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] } })
    const data = (n) => (n.any[0] && n.any[0].data) || {}
    return {
      failures: r.violations.flatMap((v) =>
        v.nodes.map((n) => ({
          target: n.target.join(' '),
          html: n.html.slice(0, 200),
          fg: data(n).fgColor,
          bg: data(n).bgColor,
          ratio: data(n).contrastRatio,
          needed: data(n).expectedContrastRatio,
        })),
      ),
      review: r.incomplete.flatMap((v) => v.nodes.map((n) => ({ html: n.html.slice(0, 160), reason: data(n).messageKey || 'unknown' }))),
      passes: r.passes.reduce((a, v) => a + v.nodes.length, 0),
    }
  })
}

const results = { base: BASE, ranAt: new Date().toISOString(), roles: {} }
let failing = 0
const browser = await chromium.launch({ headless: true, ...(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}) })
try {
  for (const role of ROLES) {
    const { context, page } = await signIn(browser, role)
    const home = new URL(page.url()).pathname
    const links = [...new Set([home, ...(await sidebarLinks(page))])]
    results.roles[role] = []
    for (const href of links) {
      const entry = { path: href }
      try {
        await page.goto(BASE + href, { waitUntil: 'domcontentloaded', timeout: 90_000 })
        await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {})
        entry.landedOn = new URL(page.url()).pathname
        Object.assign(entry, await contrast(page))
        failing += entry.failures.length
        console.log(`${role.padEnd(10)} ${href.padEnd(44)} ${entry.failures.length} fail, ${entry.review.length} review, ${entry.passes} pass`)
        for (const f of entry.failures) console.log(`    ${f.fg} on ${f.bg} = ${f.ratio} :: ${f.html.slice(0, 110)}`)
      } catch (e) {
        entry.error = String(e && e.message ? e.message : e)
        failing++
        console.log(`${role.padEnd(10)} ${href.padEnd(44)} ERROR ${entry.error.slice(0, 120)}`)
      }
      results.roles[role].push(entry)
    }
    await context.close()
  }
} finally {
  await browser.close()
  writeFileSync(OUT, JSON.stringify(results, null, 2))
  console.log(`\nResults: ${OUT}\nFailing text nodes: ${failing}`)
}
process.exit(failing > 0 ? 1 : 0)
