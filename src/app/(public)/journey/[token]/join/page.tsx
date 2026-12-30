import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { billingLabel, coachFeeAfterJoinCents, formatDollars, journeyPosition, paysAtJoin, priceLabel, stagePath } from '@/lib/get-involved/core'
import prisma from '@/lib/prisma'
import { COACH_ORDER_LINE, coveredRestCents, discountFor, REFUND_RULE_LINE } from '@/lib/discounts/core'
import { listCentsOf } from '@/lib/discounts/server'
import { noteWaitingForTerms, termsNotReady, TERMS_NOT_READY } from '@/lib/get-involved/terms-ready'
import { journeyFactsFor, journeyLinkUsable, prospectForJourney } from '@/lib/get-involved/journey'
import { getLiveTerms, prospectRoleConfig } from '@/lib/get-involved/roles'
import { userDisplayName } from '@/lib/get-involved/server'
import { needsCoachMatch } from '@/lib/get-involved/login'
import { approvalSummary } from '@/lib/get-involved/role-approval'
import { onlinePaymentAvailableFor } from '@/lib/payments'
import { JoinShell, journeyBtn, journeyCard } from '@/components/get-involved/join-shell'
import { JourneyExpired } from '@/components/get-involved/journey-expired'
import { JoinClient, JoinView } from './join-client'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Join | NowTransformed', robots: { index: false } }

const JOIN_STAGES = ['TERMS', 'PAYMENT', 'LOGIN']

export default async function JoinPage({ params, searchParams }: { params: { token: string }; searchParams?: { paid?: string; cancelled?: string; covered?: string } }) {
  const returnedPaid = searchParams?.paid === '1'
  const returnedCovered = searchParams?.covered === '1'
  const returnedCancelled = searchParams?.cancelled === '1'
  const p = await prospectForJourney(params.token)
  if (!p) return <JourneyExpired />
  const cfg = await prospectRoleConfig(p)
  const pos = journeyPosition(journeyFactsFor(p, cfg))

  if (pos.stage === 'CLOSED') {
    return <Message title="Please get in touch" body="This step is closed. If you think that's a mistake, reply to any of our emails or contact the person who invited you." />
  }
  // Back from Invo and the webhook has already created the login: say so instead of jumping away.
  if ((returnedPaid || returnedCovered) && pos.stage === 'DONE') {
    return (
      <div className={`${journeyCard} max-w-2xl mx-auto`}>
        <h1 className="text-2xl font-bold text-gray-900">{returnedCovered ? "You're all set" : 'Payment received'}</h1>
        <p className="text-gray-700">Thank you, {p.firstName}. {returnedCovered ? 'Your discount covers the fee, so there was nothing to pay. ' : ''}Your login is ready.</p>
        <a href={`/journey/${params.token}/welcome`} className={`${journeyBtn} w-full`}>Continue to your welcome page</a>
      </div>
    )
  }
  if (!JOIN_STAGES.includes(pos.stage)) {
    const path = stagePath(pos.stage, params.token)
    if (path) redirect(path)
    return <Message title="Not quite yet" body="There's an earlier step to finish first. We'll email you when it's time to join." />
  }
  if (!cfg) return <Message title="Not quite yet" body="We'll email you when it's time to join." />
  if (!journeyLinkUsable(p)) return <JourneyExpired />

  const inviter = p.invitedById ? (await userDisplayName(p.invitedById))?.public ?? null : null
  const paid = paysAtJoin(cfg)
  const base = { firstName: p.firstName, inviterName: inviter, roleLabel: cfg.label, email: p.email }
  const online = paid && onlinePaymentAvailableFor(cfg.billing)
  // The payment's own amounts (a code applied, or a staff discount): never from the browser.
  const pay = p.payment
  const held = pay ? await prisma.discountUse.findFirst({ where: { paymentId: pay.id, status: 'HELD' }, orderBy: { createdAt: 'desc' }, include: { code: { select: { code: true, kind: true, value: true, givenToProspectId: true } } } }) : null
  const listCents = pay ? listCentsOf(pay) : cfg.priceCents
  const dueCents = pay?.amountDueCents ?? listCents
  const codeOffCents = held ? discountFor(held.code.kind, held.code.value, listCents) : 0
  // Release B: a 17-and-under without a login waits here until their parent approves the role (checked again on the server).
  const approval = p.ageRange === 'UNDER_18' && !p.userId && pos.stage !== 'PAYMENT' ? await approvalSummary(p.id) : null
  let view: JoinView
  if (approval?.needed && approval.state !== 'APPROVED') {
    view = { kind: 'parent', ...base, parentFirst: approval.parentFirst, state: approval.state, sentAt: approval.sentAt }
  } else if (pos.stage === 'TERMS' && termsNotReady((await getLiveTerms(cfg.role)).body)) {
    // Terms still in [placeholder] text: nobody can accept them yet (checked again on the server). Admins hear once.
    await noteWaitingForTerms(p, cfg.label)
    return <Message title={`Join as ${cfg.label}`} body={TERMS_NOT_READY} />
  } else if (pos.stage === 'TERMS') {
    const terms = await getLiveTerms(cfg.role)
    const feeLater = coachFeeAfterJoinCents(cfg)
    view = {
      kind: 'terms', ...base, paid,
      // Coach roles: told about the fee before they join (paid after acceptance, not today), with any discount already given.
      coachFee: feeLater ? { amount: formatDollars(pay?.dueAfterJoin ? dueCents : feeLater), full: pay?.dueAfterJoin && dueCents !== feeLater ? formatDollars(feeLater) : null, refundLine: (pay?.dueAfterJoin ? dueCents : feeLater) > 0 ? REFUND_RULE_LINE : null, orderLine: COACH_ORDER_LINE } : null,
      minor: p.ageRange === 'UNDER_18', parentConsent: !!p.parentConsentAt,
      // version goes back with the form (the match check); shownVersion is the number these words get once accepted.
      terms: { version: terms.version, shownVersion: terms.id ? terms.version : terms.version + 1, body: terms.body, title: paid ? `${cfg.label} agreement` : `${cfg.label} terms` },
      price: paid ? { amount: formatDollars(cfg.priceCents), billing: billingLabel(cfg.billing), label: priceLabel(cfg), online } : null,
    }
  } else if (pos.stage === 'PAYMENT') {
    view = {
      kind: 'payment', ...base,
      amount: formatDollars(dueCents), billing: billingLabel(cfg.billing),
      list: formatDollars(listCents), discount: listCents - dueCents > 0 ? formatDollars(listCents - dueCents) : null, dueCents,
      coveredRest: held && coveredRestCents(listCents, dueCents, codeOffCents) > 0 ? formatDollars(coveredRestCents(listCents, dueCents, codeOffCents)) : null,
      code: held?.code.code ?? null, givenByTeam: !!held && held.code.givenToProspectId === p.id,
      // Codes: one-time fees only, adults only.
      codesAllowed: cfg.billing === 'ONE_TIME' && p.ageRange !== 'UNDER_18' && pay?.status === 'PENDING',
      termsVersion: p.acceptedTerms?.version ?? null,
      acceptedAt: p.roleTermsAcceptedAt?.toISOString() ?? null,
      // Pay online only while the payment is still open; a fresh checkout is made on each click.
      online: online && p.payment?.status === 'PENDING',
      failed: p.payment?.status === 'FAILED',
      notice: returnedPaid ? 'paid' : returnedCovered ? 'covered' : returnedCancelled ? 'cancelled' : null,
    }
  } else if (await needsCoachMatch(p.id)) {
    // An ambassador whose inviter has no coach: the login waits until an admin places them.
    view = { kind: 'coach', ...base, passwordSaved: !!p.pendingPasswordHash, paymentReceived: p.payment?.status === 'COMPLETED' }
  } else {
    view = { kind: 'login', ...base, paymentReceived: p.payment?.status === 'COMPLETED' }
  }
  return (
    <JoinShell rail={{ stage: pos.stage, role: p.journeyRole, ageRange: p.ageRange, roleLabel: cfg.label }}>
      <JoinClient token={params.token} view={view} />
    </JoinShell>
  )
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className={`${journeyCard} max-w-2xl mx-auto`}>
      <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
      <p className="text-gray-700">{body}</p>
    </div>
  )
}
