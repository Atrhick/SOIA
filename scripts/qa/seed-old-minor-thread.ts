/**
 * LOCAL only: an old private conversation between Mia (the QA under-18 ambassador) and Avery (the QA adult
 * ambassador), as could exist from before the under-18 messaging rule. Used to check that such a conversation
 * keeps its history but shows "Messages with this person are turned off" and takes no new messages.
 *
 *   npx tsx scripts/qa/seed-old-minor-thread.ts
 *
 * Run seed-qa-accounts.ts first. Running it again replaces the conversation (same two messages).
 * Same guard as seed-qa-accounts.ts: refuses to run unless DATABASE_URL is this machine's database from .env.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { PrismaClient } from '@prisma/client'
import { databaseUrl, isLocalDatabase } from '../program-info/db'

const DOMAIN = 'nowtransformed.test'
const THREAD_NAME = 'qa-old-minor-thread'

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
    const [mia, avery] = await Promise.all(
      [`qa-minor@${DOMAIN}`, `qa-ambassador@${DOMAIN}`].map((email) => prisma.user.findUnique({ where: { email }, select: { id: true } }))
    )
    if (!mia || !avery) throw new Error('QA accounts missing: run npx tsx scripts/qa/seed-qa-accounts.ts first.')
    await prisma.collaborationChannel.deleteMany({ where: { type: 'DIRECT_MESSAGE', name: THREAD_NAME } })
    const dm = await prisma.collaborationChannel.create({
      data: {
        type: 'DIRECT_MESSAGE',
        name: THREAD_NAME,
        isPrivate: true,
        createdById: avery.id,
        allowedRoles: [],
        members: { create: [{ userId: mia.id }, { userId: avery.id }] },
      },
    })
    await prisma.channelPost.create({ data: { channelId: dm.id, authorId: avery.id, content: 'Hi Mia, great job at the event!' } })
    await prisma.channelPost.create({ data: { channelId: dm.id, authorId: mia.id, content: 'Thanks Avery!' } })
    console.log('Old Mia / Avery conversation ready (2 messages).')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
