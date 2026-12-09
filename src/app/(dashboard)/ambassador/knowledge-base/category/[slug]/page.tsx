import { KBCategoryPage } from '@/components/knowledge-base/kb-pages'

export const dynamic = 'force-dynamic'

export default function Page({ params }: { params: { slug: string } }) {
  return <KBCategoryPage role="AMBASSADOR" slug={params.slug} />
}
