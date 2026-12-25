import { NextResponse } from 'next/server'
import { checkSchema } from '@/lib/health/schema-check'

export const dynamic = 'force-dynamic'

/**
 * Public health check: the build version and whether the database has this build's schema
 * ('ok' or 'behind' only; see src/lib/health/schema-check.ts). /api/version stays database-free.
 */
export async function GET() {
  let schema: 'ok' | 'behind' = 'behind'
  try {
    schema = await checkSchema()
  } catch {
    schema = 'behind'
  }
  return NextResponse.json(
    { version: process.env.NEXT_PUBLIC_APP_VERSION ?? '', schema },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
