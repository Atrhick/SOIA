/**
 * Read-aloud must never start by itself. Signs in (QA accounts from .env.qa.local), opens every lesson
 * of a course WITHOUT tapping anything, and records every speechSynthesis.speak call. Also checks the
 * cases where a page could be tempted to resume: a saved place in the lesson, going back/forward,
 * the tab being hidden and shown again, and a quiz answer (a tap on the quiz, not on play).
 * Exit 1 if anything was spoken without a tap on a read-aloud control.
 *
 *   node scripts/qa/read-aloud-autoplay.mjs --course <courseId> [--base http://localhost:3020] [--role ambassador|coach]
 *
 * Needs a Chromium with voices (the full Playwright Chromium has the Windows voices; the headless shell
 * reports none until late). Set PW_CHROMIUM to its chrome.exe if it isn't the default below.
 */
import { chromium } from 'playwright'
import fs from 'fs'

const arg = (n, d) => {
  const i = process.argv.indexOf(n)
  return i >= 0 ? process.argv[i + 1] : d
}
const BASE = arg('--base', 'http://localhost:3020')
const COURSE = arg('--course')
const ROLE = arg('--role', 'ambassador')
if (!COURSE) {
  console.error('Usage: node scripts/qa/read-aloud-autoplay.mjs --course <courseId> [--base url] [--role ambassador|coach]')
  process.exit(2)
}
const env = Object.fromEntries(
  fs
    .readFileSync('.env.qa.local', 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])
)
const EMAIL = env[`QA_${ROLE.toUpperCase()}_EMAIL`]
const PASSWORD = env[`QA_${ROLE.toUpperCase()}_PASSWORD`]
const EXE = process.env.PW_CHROMIUM || 'C:/Users/Admin/AppData/Local/ms-playwright/chromium-1223/chrome-win64/chrome.exe'

const browser = await chromium.launch({ executablePath: EXE, headless: true })
const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } })
await ctx.addInitScript(() => {
  window.__spoken = []
  if (!window.speechSynthesis) return
  const orig = window.speechSynthesis.speak.bind(window.speechSynthesis)
  window.speechSynthesis.speak = (u) => {
    u.volume = 0
    window.__spoken.push(u.text)
    return orig(u)
  }
})
const page = await ctx.newPage()
const failures = []
const spokenNow = () => page.evaluate(() => window.__spoken.slice())
const check = async (label, waitMs = 2500) => {
  await page.waitForTimeout(waitMs)
  const s = await spokenNow()
  if (s.length) failures.push(`${label}: spoke "${s[0].slice(0, 60)}" without a tap`)
  else console.log(`ok  ${label}`)
}

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await page.waitForTimeout(800)
await page.fill('input[type=email]', EMAIL)
await page.fill('input[type=password]', PASSWORD)
await page.click('button[type=submit]')
await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 })

const base = `${BASE}/${ROLE}/learning/${COURSE}`
await page.goto(base, { waitUntil: 'networkidle' })
const hrefs = Array.from(
  new Set(
    await page.evaluate((prefix) => Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href')).filter((h) => h && h.startsWith(prefix + '/') && !/\/(proof|certificate)$/.test(h)), new URL(base).pathname)
  )
)
// Lesson links on the course page are inside folded weeks: also open every week.
for (let round = 0; round < 40; round++) {
  const closed = page.locator('main button[aria-expanded=false]')
  if (!(await closed.count())) break
  await closed.first().click().catch(() => {})
  await page.waitForTimeout(100)
}
const more = await page.evaluate((prefix) => Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href')).filter((h) => h && h.startsWith(prefix + '/') && !/\/(proof|certificate)$/.test(h)), new URL(base).pathname)
const lessons = Array.from(new Set([...hrefs, ...more]))
if (!lessons.length) {
  console.error('No lessons found (is the account enrolled?)')
  process.exit(2)
}

// 1. Every lesson, opened cold.
let withPlayer = 0
for (const h of lessons) {
  const res = await page.goto(`${BASE}${h}`, { waitUntil: 'networkidle' })
  // A page that didn't load proves nothing: count it as a failure.
  const h1 = (await page.locator('main h1').first().innerText().catch(() => '')).trim()
  if (!res || res.status() >= 400 || h1 === '404' || !h1) {
    failures.push(`${h}: the lesson page did not load (${res?.status() ?? 'no response'})`)
    continue
  }
  if (await page.getByRole('region', { name: 'Listen to this lesson' }).count()) withPlayer++
  await check(`open ${h}`, 1500)
}
if (!withPlayer) failures.push('No lesson showed the read-aloud player, so nothing was really tested.')

// 2. A lesson with a saved place: tap play, move on, pause, leave, come back.
const first = lessons[0]
await page.goto(`${BASE}${first}`, { waitUntil: 'networkidle' })
// The visible play button: on phones, the compact row's (h-12) until it's tapped, then the full card's (h-14).
const play = page.getByRole('region', { name: 'Listen to this lesson' }).locator('button.h-14:visible, button.h-12:visible').first()
let ready = false
for (let i = 0; i < 20 && !ready; i++) {
  await page.waitForTimeout(500)
  ready = await play.isEnabled().catch(() => false)
}
if (ready) {
  await play.click()
  await page.waitForTimeout(1500)
  await play.click() // pause
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.goto(`${BASE}${first}`, { waitUntil: 'networkidle' })
  await check('back to a lesson with a saved place', 3000)
  // 3. Back and forward (the browser may restore the page from its cache).
  await page.goBack({ waitUntil: 'networkidle' })
  await page.goForward({ waitUntil: 'networkidle' })
  await check('back then forward', 3000)
  // 4. Tab hidden and shown again.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
  await check('tab hidden and shown again', 2500)
} else console.log('skip saved-place checks: no voices in this browser')

// 5. Tapping the quiz (not play) never starts the lesson reading.
for (const h of lessons) {
  await page.goto(`${BASE}${h}`, { waitUntil: 'networkidle' })
  const quiz = page.locator('[data-lesson-quiz]')
  if (!(await quiz.count())) continue
  const opt = quiz.locator('[role=radio],[role=checkbox]').first()
  if (!(await opt.count())) continue // quiz already finished here
  await opt.click()
  await check(`tap a quiz answer on ${h}`, 2000)
  break
}

await browser.close()
if (failures.length) {
  console.error(`\nFAILED (${failures.length}):\n${failures.map((f) => `  ${f}`).join('\n')}`)
  process.exit(1)
}
console.log(`\nPassed: nothing was spoken without a tap (${lessons.length} lessons, ${withPlayer} with the player).`)
