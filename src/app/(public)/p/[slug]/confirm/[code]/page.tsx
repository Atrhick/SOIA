import { lookupProgramConfirm } from '@/lib/actions/program-pages'
import { ConfirmClient } from './confirm-client'

export const metadata = { title: 'Please confirm | NowTransformed' }
export const dynamic = 'force-dynamic'

/** The parent's "tap to continue" page for a child sign-up. Opening it only reads; the button confirms. */
export default async function ProgramConfirmPage({ params }: { params: { slug: string; code: string } }) {
  const info = await lookupProgramConfirm(params.slug, params.code)
  return (
    <div className="mx-auto max-w-lg px-4 py-10">
      {info ? (
        <ConfirmClient slug={params.slug} code={params.code} programName={info.programName} childNames={info.children} done={info.done} />
      ) : (
        <div className="rounded-xl border bg-white p-6">
          <h1 className="text-xl font-bold text-gray-900">This link isn&apos;t working</h1>
          <p className="mt-2 text-gray-700">It may have expired. Please sign up again on the program page.</p>
        </div>
      )}
    </div>
  )
}
