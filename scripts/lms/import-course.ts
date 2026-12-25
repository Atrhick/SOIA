/**
 * Loads a course from a folder of markdown files (same rules as Admin > Courses > Import from markdown;
 * see src/lib/lms/markdown-import.ts). Always a dry run unless --apply.
 *
 *   npx tsx scripts/lms/import-course.ts <folder>                          dry run: counts, warnings, plan
 *   npx tsx scripts/lms/import-course.ts <folder> --apply                  creates a new DRAFT course
 *   npx tsx scripts/lms/import-course.ts <folder> --update <courseId>      dry run of updating that course
 *   npx tsx scripts/lms/import-course.ts <folder> --update <courseId> --apply
 *                                                                          updates it, keeping learners' work
 *
 * Options:
 *   --update <id> | --update-by-title   update an existing course (by id, or the one course whose title
 *                                       matches the files' title) instead of creating one
 *   --allow-removals                    let an update remove lessons/blocks/quizzes that learners have
 *                                       work on (listed in the dry run). Without it the update refuses.
 *   --remote-ok                         allow writing to a non-local database
 *   --title "Course title"              overrides the course.md title
 *   --admin <email>                     createdBy for a new course (default: the first ADMIN user)
 *
 * Images: if the folder has an images/ subfolder, every image a lesson uses under /courses/<name>/ is
 * checked there (and in public/), and with --apply the lesson images (w*, gs-*, after-* .webp, including
 * drawings like w3-l1-a.webp) are copied to public/courses/<name>/. Contact sheets, CREDITS files and
 * anything else are never copied.
 */
import fs from 'fs'
import path from 'path'
import { PrismaClient } from '@prisma/client'
import { lessonFiles, parseCourseFolder, type ImportedCourse } from '../../src/lib/lms/markdown-import'
import { createCourseFromImport, loadCourseForSync, syncCourseFromImport } from '../../src/lib/lms/server'
import { planCourseSync, riskyRemovals, type SyncPlan } from '../../src/lib/lms/course-sync'
import { isProofTitle } from '../../src/lib/lms/proof'

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const REMOTE_OK = args.includes('--remote-ok')
const ALLOW_REMOVALS = args.includes('--allow-removals')
const BY_TITLE = args.includes('--update-by-title')
const VALUE_OPTS = ['--title', '--admin', '--update']
const opt = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const folder = args.find((a, i) => !a.startsWith('--') && !VALUE_OPTS.includes(args[i - 1] ?? ''))
const LESSON_IMAGE = /^(w\d+|gs|after)-[a-z0-9-]*\.webp$/i

function summary(course: ImportedCourse) {
  let lessons = 0
  let exercises = 0
  let proofs = 0
  let quizzes = 0
  let questions = 0
  const lessonsWithoutQuiz: string[] = []
  console.log(`Course: ${opt('--title') || course.title}`)
  console.log(`Roles: ${course.allowedRoles.join(', ')} | Category: ${course.category ?? '-'} | Drip days: ${course.dripDays ?? '-'}`)
  console.log(`Voices: ${course.cast.length ? course.cast.map((c) => `${c.name} (${c.kind})`).join(', ') : '-'}`)
  for (const m of course.modules) {
    console.log(`\n${m.title}  (${m.sourceFile})${m.dimensions.length ? `  [${m.dimensions.join(' + ')}]` : ''}`)
    for (const l of m.lessons) {
      lessons++
      const ex = l.blocks.filter((b) => b.type === 'EXERCISE')
      const pr = ex.filter((b) => isProofTitle(b.title))
      const qz = l.blocks.filter((b) => b.type === 'LESSON_QUIZ')
      const qn = qz.reduce((a, b) => a + (b.type === 'LESSON_QUIZ' ? b.content.questions.length : 0), 0)
      exercises += ex.length
      proofs += pr.length
      quizzes += qz.length
      questions += qn
      if (!qz.length) lessonsWithoutQuiz.push(`${m.title} > ${l.title}`)
      const bits = [`${l.estimatedDuration} min`, ex.length ? `${ex.length} exercise(s)${pr.length ? `, ${pr.length} proof` : ''}` : '', qn ? `quiz ${qn} q` : 'no quiz']
      console.log(`  - ${l.title}  [${bits.filter(Boolean).join(', ')}]`)
    }
  }
  console.log(
    `\nTotals: ${course.modules.length} groups, ${lessons} lessons, ${exercises} exercises (${proofs} proof), ${quizzes} quizzes with ${questions} questions, ${course.images.length} images.`
  )
  if (lessonsWithoutQuiz.length && lessonsWithoutQuiz.length < lessons)
    console.log(`Lessons without a quiz (${lessonsWithoutQuiz.length}):\n${lessonsWithoutQuiz.map((l) => `  - ${l}`).join('\n')}`)
}

/** Checks every image the lessons use; returns the files to copy into public/. */
function checkImages(course: ImportedCourse, warnings: string[]): { from: string; to: string }[] {
  const imagesDir = folder ? path.join(folder, 'images') : ''
  const hasDir = !!imagesDir && fs.existsSync(imagesDir)
  const publicDir = path.join(process.cwd(), 'public')
  const copies: { from: string; to: string }[] = []
  const targetDirs = new Set<string>()
  for (const src of course.images) {
    if (/^https?:/i.test(src)) continue
    const rel = src.replace(/^\//, '')
    const name = path.basename(rel)
    const inPublic = fs.existsSync(path.join(publicDir, rel))
    const inFolder = hasDir && fs.existsSync(path.join(imagesDir, name))
    if (!inPublic && !inFolder) warnings.push(`Image missing: ${src} (not in ${hasDir ? 'images/ or ' : ''}public/).`)
    else if (inFolder && !LESSON_IMAGE.test(name)) warnings.push(`Image ${name} is used but its name isn't a lesson image (w*, gs-*, after-*.webp), so it won't be copied.`)
    if (rel.startsWith('courses/')) targetDirs.add(path.dirname(rel))
  }
  if (hasDir) {
    const target = targetDirs.size === 1 ? Array.from(targetDirs)[0] : 'courses/leadership'
    if (targetDirs.size > 1) warnings.push(`Lessons use images from several folders (${Array.from(targetDirs).join(', ')}); copying to public/${target}.`)
    const files = fs.readdirSync(imagesDir).filter((f) => LESSON_IMAGE.test(f))
    const used = new Set(course.images.map((s) => path.basename(s)))
    const unused = files.filter((f) => !used.has(f))
    if (unused.length) warnings.push(`${unused.length} image(s) in images/ aren't used by any lesson yet: ${unused.slice(0, 10).join(', ')}${unused.length > 10 ? ', ...' : ''}`)
    for (const f of files) copies.push({ from: path.join(imagesDir, f), to: path.join(publicDir, target, f) })
    const skipped = fs.readdirSync(imagesDir).filter((f) => !LESSON_IMAGE.test(f))
    console.log(`\nImages: ${files.length} lesson image(s) in images/ to copy to public/${target}/${skipped.length ? ` (not copied: ${skipped.join(', ')})` : ''}.`)
  }
  return copies
}

function printPlan(plan: SyncPlan) {
  const c = plan.counts
  console.log('\nUpdate plan (learners keep their work on everything kept):')
  console.log(`  Groups:   ${c.weeks.kept} kept, ${c.weeks.added} added, ${c.weeks.removed} removed`)
  console.log(`  Lessons:  ${c.lessons.kept} kept, ${c.lessons.added} added, ${c.lessons.removed} removed`)
  console.log(`  Blocks:   ${c.blocks.kept} kept (${c.blocks.changed} with changed text), ${c.blocks.added} added, ${c.blocks.removed} removed`)
  console.log(`  Quiz questions: ${c.quizQuestions.kept} kept, ${c.quizQuestions.added} added, ${c.quizQuestions.removed} removed`)
  if (plan.notes.length) console.log(`\nNotes:\n${plan.notes.map((n) => `  - ${n}`).join('\n')}`)
  if (plan.removals.length) {
    console.log('\nWould be removed:')
    for (const r of plan.removals) console.log(`  ${r.learnerData ? '!!' : '- '} ${r.kind}: ${r.where}${r.learnerData ? `  (${r.learnerData} learner(s) have work here)` : ''}`)
  }
  const risky = riskyRemovals(plan)
  if (risky.length && !ALLOW_REMOVALS)
    console.log(`\n${risky.length} removal(s) would delete learners' work. Check the files (a renamed lesson moved to another week can't be matched). Add --allow-removals only if that is intended.`)
}

async function main() {
  if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    console.error('Usage: npx tsx scripts/lms/import-course.ts <folder> [--apply] [--update <courseId> | --update-by-title] [--allow-removals] [--remote-ok] [--title "..."] [--admin email]')
    process.exit(1)
  }
  const files = lessonFiles(fs.readdirSync(folder).map((name) => ({ name }))).kept
    .map(({ name: f }) => f)
    .map((f) => ({ name: f, content: fs.readFileSync(path.join(folder, f), 'utf8') }))
  const course = parseCourseFolder(files)
  summary(course)
  const warnings = [...course.warnings]
  const copies = checkImages(course, warnings)
  if (warnings.length) console.log(`\nWarnings (${warnings.length}):\n${warnings.map((w) => `  ! ${w}`).join('\n')}`)
  if (!course.modules.length) {
    console.error('\nNo modules with lessons found. Nothing to import.')
    process.exit(1)
  }

  const updating = !!opt('--update') || BY_TITLE
  const url = process.env.DATABASE_URL ?? ''
  const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)
  if (APPLY && !local && !REMOTE_OK) {
    console.error('\nDATABASE_URL is not local. Add --remote-ok if you really mean to write there.')
    process.exit(1)
  }
  if (!updating && !APPLY) {
    console.log('\nDry run. Add --apply to create the draft course (or --update <courseId> to update one).')
    return
  }

  const prisma = new PrismaClient()
  try {
    if (updating) {
      const title = opt('--title') || course.title
      const target = opt('--update')
        ? await prisma.lMSCourse.findUnique({ where: { id: opt('--update')! }, select: { id: true, title: true, status: true } })
        : await (async () => {
            const found = await prisma.lMSCourse.findMany({ where: { title }, select: { id: true, title: true, status: true } })
            if (found.length > 1) throw new Error(`${found.length} courses are called "${title}". Use --update <courseId>.`)
            return found[0] ?? null
          })()
      if (!target) throw new Error('Course to update not found.')
      const existing = await loadCourseForSync(prisma, target.id)
      const plan = planCourseSync(existing, course)
      console.log(`\nUpdating "${target.title}" (${target.id}, ${target.status}).`)
      printPlan(plan)
      if (!APPLY) {
        console.log('\nDry run. Add --apply to update the course.')
        return
      }
      if (riskyRemovals(plan).length && !ALLOW_REMOVALS) {
        console.error('\nNot updated: it would remove learners\' work (see above).')
        process.exit(1)
      }
      await prisma.$transaction((tx) => syncCourseFromImport(tx, target.id, course, plan, { allowRemovals: ALLOW_REMOVALS, title: opt('--title') }), {
        timeout: 120_000,
      })
      console.log(`\nUpdated course ${target.id}. Its status (${target.status}) was not changed.`)
    } else {
      const adminEmail = opt('--admin')
      const admin = await prisma.user.findFirst({
        where: adminEmail ? { email: adminEmail.toLowerCase() } : { role: 'ADMIN' },
        select: { id: true, email: true },
        orderBy: { createdAt: 'asc' },
      })
      if (!admin) throw new Error('No admin user found for createdBy')
      const id = await prisma.$transaction((tx) => createCourseFromImport(tx, course, admin.id, { title: opt('--title') }), { timeout: 120_000 })
      console.log(`\nCreated draft course ${id} (by ${admin.email}). Open /admin/lms/${id} to check and publish it.`)
    }
    if (copies.length) {
      for (const c of copies) {
        fs.mkdirSync(path.dirname(c.to), { recursive: true })
        fs.copyFileSync(c.from, c.to)
      }
      console.log(`Copied ${copies.length} image(s) to ${path.relative(process.cwd(), path.dirname(copies[0].to))}/.`)
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
