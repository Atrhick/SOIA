// Server-side only (not 'use server', so nothing here is a public endpoint).
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { COACH_PATH_FEATURE } from './coach-ready'
import { readSafetyPage, type SafetyPage } from './safety-page'

type Settings = Record<string, unknown>

/** The stored safety page (draft or published), or the default draft. */
export async function loadSafetyPage(): Promise<SafetyPage> {
  const row = await prisma.featureConfig.findUnique({ where: { feature: COACH_PATH_FEATURE }, select: { settings: true } })
  return readSafetyPage((row?.settings as Settings | null)?.safetyPage)
}

/** The page only once it is published; null means no link and a 404 for everyone but admins. */
export async function publishedSafetyPage(): Promise<SafetyPage | null> {
  const p = await loadSafetyPage()
  return p.publishedAt ? p : null
}

/**
 * Changes COACH_PATH settings under a row lock, so the Coach Ready course and the safety page (both kept in the
 * same JSON) never overwrite each other. `change` returns the new settings, or a string to refuse with.
 */
export async function updateCoachPathSettings(change: (s: Settings) => Settings | string): Promise<Settings | string> {
  return prisma.$transaction(async (tx) => {
    await tx.featureConfig.upsert({
      where: { feature: COACH_PATH_FEATURE },
      create: { feature: COACH_PATH_FEATURE, isEnabled: true, enabledForCoaches: true, enabledForAmbassadors: false, settings: {} },
      update: {},
    })
    const rows = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`SELECT settings FROM feature_configs WHERE feature = ${COACH_PATH_FEATURE} FOR UPDATE`
    const now = (rows[0]?.settings as Settings | null) ?? {}
    const next = change({ ...now })
    if (typeof next === 'string') return next
    await tx.featureConfig.update({ where: { feature: COACH_PATH_FEATURE }, data: { settings: next as Prisma.InputJsonValue } })
    return next
  })
}
