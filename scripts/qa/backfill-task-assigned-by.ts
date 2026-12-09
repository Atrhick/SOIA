// LOCAL ONLY: fills Task.assignedById on rows made before the column existed.
//
//   npx tsx scripts/qa/backfill-task-assigned-by.ts            (dry run: counts only)
//   npx tsx scripts/qa/backfill-task-assigned-by.ts --apply
//
// For each task with someone on it and no assignedById: the person in the latest TASK_REASSIGNED or
// TASK_ASSIGNED audit row that gave it to its CURRENT assignee, else the creator. Tasks with nobody on
// them stay null. Idempotent: only rows still null are touched, so running it again changes nothing.
// Refuses anything but the local database from .env (production has no task rows, so it needs none).
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { PrismaClient } from '@prisma/client'
import { databaseUrl, isLocalDatabase } from '../program-info/db'

function envFileUrl(): string | null {
  try {
    const line = readFileSync(resolve(__dirname, '..', '..', '.env'), 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l))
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

/** The audit row's "to" (who the task went to), if it is readable. */
function auditTo(details: string | null): string | null {
  try {
    const d = JSON.parse(details ?? '{}') as { to?: unknown; assigneeId?: unknown }
    const to = d.to ?? d.assigneeId
    return typeof to === 'string' ? to : null
  } catch {
    return null
  }
}

async function main() {
  guard()
  const apply = process.argv.includes('--apply')
  const prisma = new PrismaClient()
  try {
    const tasks = await prisma.task.findMany({
      where: { assignedById: null, assigneeId: { not: null } },
      select: { id: true, assigneeId: true, createdById: true },
    })
    const audits = tasks.length
      ? await prisma.auditLog.findMany({
          where: { entityType: 'Task', entityId: { in: tasks.map((t) => t.id) }, action: { in: ['TASK_REASSIGNED', 'TASK_ASSIGNED'] } },
          orderBy: { createdAt: 'desc' },
          select: { entityId: true, userId: true, action: true, details: true },
        })
      : []

    let fromAudit = 0
    let fromCreator = 0
    const updates: { id: string; by: string }[] = []
    for (const t of tasks) {
      // Newest first: the latest move to the current assignee. A TASK_ASSIGNED row is the first assignment
      // (to the assignee it was created for), so it counts when its "to" is missing too.
      const hit = audits.find(
        (a) => a.entityId === t.id && a.userId && (auditTo(a.details) === t.assigneeId || (a.action === 'TASK_ASSIGNED' && !auditTo(a.details)))
      )
      if (hit?.userId) fromAudit++
      else fromCreator++
      updates.push({ id: t.id, by: hit?.userId ?? t.createdById })
    }
    console.log(`Tasks to fill: ${updates.length} (${fromAudit} from the audit log, ${fromCreator} from the creator).`)
    if (!apply) {
      console.log('Dry run: nothing changed. Add --apply to write.')
      return
    }
    let changed = 0
    for (const u of updates) {
      // Conditional: a row filled in the meantime (by the app) is left alone.
      const { count } = await prisma.task.updateMany({ where: { id: u.id, assignedById: null }, data: { assignedById: u.by } })
      changed += count
    }
    console.log(`Filled ${changed} tasks.`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
