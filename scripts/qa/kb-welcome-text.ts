/**
 * LOCAL only: renames the seeded "Welcome to StageOneInAction" knowledge base article to NowTRANSFORMED
 * (prisma/seed.ts now creates it with the new text, but its upsert never updates an existing row).
 *
 *   npx tsx scripts/qa/kb-welcome-text.ts
 *
 * Same guard as seed-qa-accounts.ts: refuses to run unless DATABASE_URL is this machine's database from .env.
 */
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

async function main() {
  const url = new URL(databaseUrl())
  const local = ['localhost', '127.0.0.1'].includes(url.hostname) && isLocalDatabase(url.toString(), envFileUrl())
  console.log(`Database: ${url.hostname}:${url.port || '5432'}${url.pathname} (${local ? 'local' : 'REMOTE'})`)
  if (!local) {
    console.error('Refusing to run: this script only writes to the local database (localhost:5432 from .env).')
    process.exit(1)
  }
  const prisma = new PrismaClient()
  try {
    const a = await prisma.kBArticle.findUnique({ where: { slug: 'welcome-to-stageoneinaction' }, select: { id: true, content: true } })
    if (!a) return console.log('No seeded welcome article here; nothing to change.')
    await prisma.kBArticle.update({
      where: { id: a.id },
      data: {
        title: 'Welcome to NowTRANSFORMED',
        content: a.content.replace(/StageOneInAction/g, 'NowTRANSFORMED'),
        excerpt: 'Get started with the NowTRANSFORMED Back Office.',
      },
    })
    console.log('Updated the welcome article.')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
