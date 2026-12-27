import type { Metadata } from 'next'
import { CONSENT_CLOSED_LINE, consentState } from '@/lib/ambassador-consent/core'
import { loadConsentPage } from '@/lib/ambassador-consent/server'
import { ParentConsentClient } from './parent-consent-client'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Parent consent | NowTransformed', robots: { index: false }, referrer: 'no-referrer' }

/** The parent's page from the consent email. Opening it only reads: consent is recorded by the button. */
export default async function ParentConsentPage({ params }: { params: { token: string } }) {
  const row = await loadConsentPage(params.token)
  const state = row ? consentState(row, new Date()) : null
  if (state === 'CLOSED') {
    return (
      <div className="max-w-lg mx-auto bg-white border border-gray-200 rounded-2xl p-8 text-center">
        <h1 className="text-2xl font-bold text-gray-900">No longer needed</h1>
        <p className="mt-3 text-gray-600">{CONSENT_CLOSED_LINE}</p>
      </div>
    )
  }
  if (!row || state === 'DECLINED' || state === 'EXPIRED') {
    return (
      <div className="max-w-lg mx-auto bg-white border border-gray-200 rounded-2xl p-8 text-center">
        <h1 className="text-2xl font-bold text-gray-900">This consent link is no longer valid</h1>
        <p className="mt-3 text-gray-600">It may have expired, been replaced by a newer email, or already been used to say no. Reply to our email if you need help.</p>
      </div>
    )
  }
  const a = row.ambassador
  const parentName = [a.parentFirstName, a.parentLastName].filter(Boolean).join(' ')
  return (
    <ParentConsentClient
      token={params.token}
      childFirst={a.firstName}
      parentName={parentName}
      coachName={[a.coach?.firstName, a.coach?.lastName].filter(Boolean).join(' ') || null}
      relationship={/guardian/i.test(a.parentRelationship ?? '') ? 'Legal guardian' : 'Parent'}
      alreadyGiven={state === 'GIVEN'}
    />
  )
}
