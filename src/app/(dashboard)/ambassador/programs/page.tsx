import type { Metadata } from 'next'
import { MyProgramsRoute } from '@/components/program-info/coach/screens'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Program pages' }

export default function Page({ searchParams }: { searchParams?: { ask?: string | string[] } }) {
  return <MyProgramsRoute role="AMBASSADOR" searchParams={searchParams} />
}
