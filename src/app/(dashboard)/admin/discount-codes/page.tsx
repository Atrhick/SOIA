import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { listRoleConfigs } from '@/lib/get-involved/roles'
import { isCoachRole, roleLabel } from '@/lib/get-involved/core'
import { chicagoYmd, countsTowardLimit, dollars, discountWords, reasonLabel } from '@/lib/discounts/core'
import { csvCell } from '@/lib/event-plans/guests-csv'
import { DiscountCodesClient, type CodeRow, type RoleOption } from './discount-codes-client'

export const dynamic = 'force-dynamic'

const day = (d: Date | null) => (d ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }).format(d) : '')

/** Discount codes: make, turn on/off, change limits, see who used them and what they took off. Admins only. */
export default async function DiscountCodesPage() {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') redirect('/login')
  const now = new Date()
  const [codes, configs] = await Promise.all([
    prisma.discountCode.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        givenToProspect: { select: { firstName: true, lastName: true } },
        uses: { include: { prospect: { select: { id: true, firstName: true, lastName: true } }, payment: { select: { status: true } } }, orderBy: { createdAt: 'desc' } },
      },
    }),
    listRoleConfigs(),
  ])
  const roles: RoleOption[] = configs
    .filter((c) => c.billing === 'ONE_TIME' && c.priceCents > 0)
    .map((c) => ({ value: c.role, label: c.label, priceCents: c.priceCents, coach: isCoachRole(c.role) }))

  const rows: CodeRow[] = codes.map((c) => {
    const used = c.uses.filter((u) => u.status === 'USED')
    const live = c.uses.filter((u) => countsTowardLimit(u, now)).length
    return {
      id: c.id, code: c.code, kind: c.kind, value: c.value, words: discountWords(c.kind, c.value), reason: c.reason, reasonLabel: reasonLabel(c.reason), note: c.note,
      roles: c.roles, roleNames: c.roles.map((r) => roleLabel(r)).join(', '), endsAt: c.endsAt ? chicagoYmd(c.endsAt) : null, endsOn: day(c.endsAt), maxUses: c.maxUses, active: c.active,
      ended: !!c.endsAt && c.endsAt <= now, usesCounted: live, usedCount: used.length,
      givenTo: c.givenToProspect ? `${c.givenToProspect.firstName} ${c.givenToProspect.lastName}` : null,
      givenCents: used.reduce((n, u) => n + (u.discountCents ?? 0), 0),
      collectedCents: used.filter((u) => u.payment?.status !== 'REFUNDED').reduce((n, u) => n + (u.amountDueCents ?? 0), 0),
      deletable: !c.uses.some((u) => u.status === 'USED' || u.status === 'HELD'),
      uses: used.map((u) => ({ prospectId: u.prospect.id, name: `${u.prospect.firstName} ${u.prospect.lastName}`, on: day(u.usedAt), off: dollars(u.discountCents ?? 0), paid: dollars(u.amountDueCents ?? 0), refunded: u.payment?.status === 'REFUNDED' })),
    }
  })

  const byReason = new Map<string, { given: number; collected: number; uses: number }>()
  for (const r of rows) {
    const t = byReason.get(r.reasonLabel) ?? { given: 0, collected: 0, uses: 0 }
    t.given += r.givenCents; t.collected += r.collectedCents; t.uses += r.usedCount
    byReason.set(r.reasonLabel, t)
  }
  const totals = Array.from(byReason.entries()).map(([reason, t]) => ({ reason, uses: t.uses, given: dollars(t.given), collected: dollars(t.collected) }))

  const head = ['Code', 'Discount', 'Reason', 'Note', 'Roles', 'Ends', 'Max uses', 'Uses', 'On', 'Given to', 'Person', 'Used on', 'Taken off', 'Paid', 'Refunded']
  const lines: string[] = [head.map(csvCell).join(',')]
  for (const r of rows) {
    const base = [r.code, r.words, r.reasonLabel, r.note ?? '', r.roleNames, r.endsOn, r.maxUses, r.usedCount, r.active ? 'yes' : 'no', r.givenTo ?? '']
    if (!r.uses.length) lines.push([...base, '', '', '', '', ''].map(csvCell).join(','))
    for (const u of r.uses) lines.push([...base, u.name, u.on, u.off, u.paid, u.refunded ? 'yes' : 'no'].map(csvCell).join(','))
  }
  const csv = '\uFEFF' + lines.join('\r\n') + '\r\n'

  return (
    <div className="space-y-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-900">Discount codes</h1>
        <p className="text-gray-600 mt-1">Codes take money off a one-time fee (the coach fee, or a paid role at Join). A person types the code; the price is always worked out by the app. Under-18s never see a code box.</p>
      </div>
      <DiscountCodesClient rows={rows} roles={roles} totals={totals} csv={csv} />
    </div>
  )
}
