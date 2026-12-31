import { InterestStartPage, interestMetadata } from '@/components/interests/start-page'

export const dynamic = 'force-dynamic'
// Closed: only "NowTransformed". Open: the assessment's title, never a person's name (rule 14). Never indexed.
export function generateMetadata({ params }: { params: { slug?: string[] } }) {
  return interestMetadata('coach', params.slug)
}

export default async function Page({ params, searchParams }: { params: { slug?: string[] }; searchParams: { via?: string | string[] } }) {
  return <InterestStartPage kind="coach" slugParts={params.slug} via={searchParams?.via} />
}
