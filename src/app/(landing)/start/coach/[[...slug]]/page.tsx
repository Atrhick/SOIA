import type { Metadata } from 'next'
import { InterestStartPage } from '@/components/interests/start-page'

export const dynamic = 'force-dynamic'
// Nothing personal or from the assessment in the title (rule 14); never indexed.
export const metadata: Metadata = { title: 'NowTransformed', robots: { index: false, follow: false } }

export default async function Page({ params, searchParams }: { params: { slug?: string[] }; searchParams: { via?: string | string[] } }) {
  return <InterestStartPage kind="coach" slugParts={params.slug} via={searchParams?.via} />
}
