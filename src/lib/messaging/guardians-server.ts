// Server-side only (not 'use server', so nothing here is a public endpoint).
import { prisma } from '@/lib/prisma'
import { isMinor, requiredParents, type GuardianCheck } from './guardians'

/** Loads the ambassadors among these logins and works out which parents must join a private conversation. */
export async function checkGuardians(participantIds: string[]): Promise<GuardianCheck> {
  const ids = Array.from(new Set(participantIds))
  const ambassadors = await prisma.ambassador.findMany({
    where: { userId: { in: ids } },
    select: {
      userId: true,
      dateOfBirth: true,
      parentUserId: true,
      parentFirstName: true,
      parentLastName: true,
      parentEmail: true,
      parentPhone: true,
    },
  })
  return requiredParents(
    ids,
    ambassadors.filter((a): a is typeof a & { userId: string } => !!a.userId),
  )
}

/** Is this login an under-18 ambassador? isMinor() on their Ambassador row; no row = not a minor. */
export async function ambassadorIsMinor(userId: string, today: Date = new Date()): Promise<boolean> {
  const a = await prisma.ambassador.findUnique({
    where: { userId },
    select: { userId: true, dateOfBirth: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true },
  })
  return !!a && isMinor({ ...a, userId }, today)
}
