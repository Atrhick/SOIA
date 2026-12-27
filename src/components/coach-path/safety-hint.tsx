import Link from 'next/link'
import { ShieldCheck } from 'lucide-react'
import { publishedSafetyPage } from '@/lib/coach-path/safety-page-server'

/**
 * "Something feel wrong? See who to tell." on the ambassador's This week page and the parent's home (QA): on a phone
 * the menu link is hidden behind the menu button. Renders nothing until the safety page is published.
 */
export async function SafetyHint() {
  if (!(await publishedSafetyPage().catch(() => null))) return null
  return (
    <p className="text-sm text-gray-700">
      <Link href="/safety" className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary-700 underline underline-offset-2">
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
        Something feel wrong? See who to tell.
      </Link>
    </p>
  )
}
