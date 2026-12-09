import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="mx-auto max-w-3xl rounded-lg border border-gray-200 bg-white p-6 text-center">
      <h1 className="text-xl font-semibold text-gray-900">Article not found</h1>
      <p className="mt-2 text-gray-600">It may have been deleted, or its slug changed.</p>
      <Link href="/admin/knowledge-base" className="mt-4 inline-flex min-h-[44px] items-center font-medium text-primary-700 hover:underline">
        Back to the Knowledge Base
      </Link>
    </div>
  )
}
