'use client'

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Copy, Loader2, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { cancelGuest, copyGuestConsentLink, eraseGuest, exportGuestsCsv, resendGuestConsent } from '@/lib/actions/event-plan-guests'
import { CONSENT_META, GUEST_STATUS_META, SOURCE_WORD, guestsTopLine, listWords, minorGuestLine, placesOf, waitGroupWords } from '@/lib/event-plans/guests'
import type { GuestListDTO, GuestRowDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { fmtDay, fmtIsoInZone } from './overview-format'
import { AddGuestDialog, SignupSettingsPanel, UploadGuestsDialog } from './guests-forms'
import { nb, NoBreak } from '@/components/ui/no-break'

export type GuestsClientData = GuestListDTO & {
  eventDay: string
  zone: string
  today: string
  history: { guestId: string; kind: string; outcome: string; at: string; byName: string; note: string | null }[]
  canCopyConsentLink: boolean
  /** Guest id -> the other guests on the same sign-up (the adult and the under-18s they brought). */
  groups: Record<string, string[]>
  /** QA A10: under-18s waiting, free places, and the size of the group at the head of the waiting list. */
  waitInfo: { minorsWaiting: number; free: number | null; nextGroupSize: number | null }
}

type Filter = 'ALL' | 'ADULTS' | 'MINORS' | 'PENDING' | 'MISSING' | 'WAITLIST' | 'CANCELLED' | 'CHECKED_IN'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'ADULTS', label: 'Adults' },
  { key: 'MINORS', label: 'Under 18' },
  { key: 'PENDING', label: 'Waiting for parent' },
  { key: 'MISSING', label: 'Consent missing' },
  { key: 'WAITLIST', label: 'Waiting list' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'CHECKED_IN', label: 'Checked in' },
]

const KIND_WORD: Record<string, string> = { CHECK_IN: 'Checked in', UNDO_CHECK_IN: 'Check-in undone', CHECK_OUT: 'Signed out', WALK_UP: 'Walk-up added' }
const OUTCOME_WORD: Record<string, string> = {
  APPLIED: '', ALREADY: ' (already done on another desk)', REFUSED_CONSENT: ' (refused: no parent consent)', REFUSED_STATUS: ' (refused: not registered)',
  NOT_FOUND: ' (not found)', UNDO_STALE: ' (undo refused)',
}

function Pill({ meta }: { meta: { word: string; shape: string; className: string } }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', meta.className)}>
      {meta.shape && <span aria-hidden="true">{meta.shape}</span>}
      <NoBreak>{meta.word}</NoBreak>
    </span>
  )
}

function ConsentCell({ g, labelled = false }: { g: GuestRowDTO; labelled?: boolean }) {
  if (!g.isMinor) return <span className="text-gray-600">Not needed</span>
  // A cancelled place has no consent state to chase (QA A12). On the cards there is no column heading, so the
  // dash carries its "Consent" label (QA B13).
  if (g.status === 'CANCELLED') {
    return labelled
      ? <span className="whitespace-nowrap text-gray-600">Consent: <span aria-hidden="true">—</span><span className="sr-only">none (place cancelled)</span></span>
      : <span className="text-gray-600">—</span>
  }
  return <Pill meta={CONSENT_META[g.consent]} />
}

function matches(g: GuestRowDTO, f: Filter): boolean {
  switch (f) {
    case 'ADULTS': return !g.isMinor && g.status !== 'CANCELLED'
    case 'MINORS': return g.isMinor && g.status !== 'CANCELLED'
    // "Missing" = no request yet; a request sent and not answered is "Waiting for parent".
    case 'PENDING': return g.isMinor && g.status === 'REGISTERED' && g.consent === 'PENDING'
    case 'MISSING': return g.isMinor && g.status === 'REGISTERED' && g.consent !== 'CONFIRMED' && g.consent !== 'PENDING'
    case 'WAITLIST': return g.status === 'WAITLISTED'
    case 'CANCELLED': return g.status === 'CANCELLED'
    case 'CHECKED_IN': return !!g.checkedInAt
    default: return true // All = everyone, cancelled included ("Cancelled" narrows to them)
  }
}

/** Parts longer than this may wrap inside (at their spaces); shorter ones never break. */
const LONG_PART = 32
/** The spaces around a shape (▲, ◆, ✓) become non-breaking, so a shape is never alone on a line. */
const glueShapes = (s: string) => s.replace(/ ?([▲◆✓]) ?/g, (m, shape: string) => `${m.startsWith(' ') ? '\u00a0' : ''}${shape}${m.endsWith(' ') ? '\u00a0' : ''}`)

/**
 * A " · " line. Each "·" stays at the end of the part before it, so it is never alone at the start of a line
 * (QA F3); short parts never break inside, and a long one (e.g. "adults on duty: 3 (at least 1 for every 10
 * under-18s)") wraps at its spaces, so the line fits a 360px screen without sideways scroll.
 */
function Parts({ text, className }: { text: string; className?: string }) {
  const parts = text.split(' · ')
  return (
    <p className={cn('min-w-0 break-words', className)}>
      {parts.map((p, i) => {
        const last = i === parts.length - 1
        const label = last ? p : `${p}\u00a0·`
        const long = p.length > LONG_PART
        return (
          <Fragment key={i}>
            <span className={long ? undefined : 'whitespace-nowrap'}>{/* "under-18s" never breaks at its hyphen (QA A15, D1). */}<NoBreak>{long ? glueShapes(label) : label}</NoBreak></span>
            {last ? '' : ' '}
          </Fragment>
        )
      })}
    </p>
  )
}

/** "Email or parent" text for FULL viewers. */
function contactText(g: GuestRowDTO): string {
  return g.isMinor ? [g.parentName, g.parentEmail].filter(Boolean).join(' · ') : g.email ?? ''
}

/** The Guests tab (SPEC P3-5). Emails and phones are already removed by the loader below FULL. */
export function GuestsClient({ data, planId, readOnly }: { data: GuestsClientData; planId: string; readOnly: boolean }) {
  const router = useRouter()
  const c = data.counts
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('ALL')
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [settings, setSettings] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const opener = useRef<HTMLElement | null>(null)
  const full = data.access === 'FULL'
  const eventDayOrLater = data.today >= data.eventDay

  const byId = useMemo(() => new Map(data.guests.map((g) => [g.id, g])), [data.guests])
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    const out = data.guests.filter((g) => matches(g, filter) && (!q || `${g.firstName} ${g.lastName}`.toLowerCase().includes(q)))
    // The waiting list reads in queue order (QA F2); everything else by name (the loader's order).
    return filter === 'WAITLIST' ? [...out].sort((a, b) => (a.waitlistPosition ?? 1e9) - (b.waitlistPosition ?? 1e9)) : out
  }, [data.guests, query, filter])
  /** "with Riley": the rest of a waiting-list guest's sign-up group, waiting with them (QA F2). */
  const withWords = (g: GuestRowDTO) => waitGroupWords(g, data.groups ?? {}, byId)
  /** QA A4: "#2 · with Uli and Vin": the group's one number, then who waits with them (adult first). */
  const waitWords = (g: GuestRowDTO) => (g.waitlistPosition ? [`#${g.waitlistPosition}`, withWords(g)].filter(Boolean).join(' · ') : null)
  const open = data.guests.find((g) => g.id === openId) ?? null

  // The under-18 consent counts show once, in the under-18 line below (minorGuestLine). QA A10: "no under-18s"
  // only when none are registered or waiting; free places the next group can't use are explained.
  const wi = data.waitInfo ?? { minorsWaiting: 0, free: null, nextGroupSize: null }
  const topLine = guestsTopLine(c, { ...wi, showCheckedIn: eventDayOrLater })
  const btn = 'w-full sm:w-auto'

  function copySignup() {
    if (!data.signup?.publicUrl) return
    void navigator.clipboard?.writeText(data.signup.publicUrl).then(() => setNotice('Sign-up link copied.'), () => setNotice(data.signup!.publicUrl))
  }

  function doExport() {
    start(async () => {
      const r = await exportGuestsCsv(planId)
      if (!r.ok || !r.data) { setNotice(r.ok ? 'Nothing to export.' : r.error); return }
      const blob = new Blob([r.data.csv], { type: 'text/csv;charset=utf-8' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = r.data.fileName
      a.click()
      URL.revokeObjectURL(a.href)
    })
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section aria-labelledby="guests-top-h" className={cn(kit.card, 'space-y-3')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="guests-top-h" className="text-base font-semibold text-gray-900">Guests</h2>
          <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold', c.signupOpen ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-700')}>
            <span aria-hidden="true">{c.signupOpen ? '●' : '○'}</span>{c.signupOpen ? nb('Sign-up is open') : nb('Sign-up is closed')}
          </span>
        </div>
        <Parts text={topLine} className="text-base text-gray-800" />
        {c.minors > 0 && <Parts text={`${minorGuestLine(c)} · A guest without consent can't be checked in.`} className="text-sm text-gray-700" />}
        {c.priceNote && <p className="text-sm text-gray-700"><NoBreak>{c.priceNote}</NoBreak></p>}
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
          {/* A real navigation (not a Next Link), so the desk's service worker sees it (P3-7). */}
          {data.deskHref && <a href={data.deskHref} className={cn(kit.primary, btn)}><span>Open <NoBreak>check-in</NoBreak> desk</span></a>}
          {!readOnly && data.canAdd && <button type="button" className={cn(kit.secondary, btn)} onClick={() => setAdding(true)}>Add guest</button>}
          {!readOnly && data.canUpload && <button type="button" className={cn(kit.secondary, btn)} onClick={() => setUploading(true)}>Upload a spreadsheet</button>}
          {!readOnly && data.signup && <button type="button" className={cn(kit.secondary, btn)} aria-expanded={settings} onClick={() => setSettings((s) => !s)}><span><NoBreak>Sign-up</NoBreak> settings</span></button>}
          {data.signup?.open && data.signup.publicUrl && <button type="button" className={cn(kit.secondary, btn)} onClick={copySignup}><Copy className="h-4 w-4" aria-hidden /><span>Copy <NoBreak>sign-up</NoBreak> link</span></button>}
          {data.canExport && <button type="button" className={cn(kit.secondary, btn)} disabled={pending} onClick={doExport}>{pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Export CSV</button>}
        </div>
        {data.signup?.approval === 'WAITING' && !settings && (
          <p className="text-sm font-semibold text-amber-800">◆ Waiting for an admin to approve this page</p>
        )}
        {notice && <p role="status" className="break-all text-sm text-gray-800"><NoBreak>{notice}</NoBreak></p>}
      </section>

      {settings && data.signup && (
        <SignupSettingsPanel
          planId={planId}
          signup={data.signup}
          onClose={() => setSettings(false)}
          onSaved={(open) => setNotice(`Sign-up settings saved. Sign-up is ${open ? 'open' : 'closed'}.`)}
        />
      )}

      {data.access === 'COUNTS' ? (
        <p className={cn(kit.card, 'text-base text-gray-700')}>The Registration team looks after the guest list.</p>
      ) : data.guests.length === 0 ? (
        <section aria-labelledby="guests-empty-h" className={cn(kit.card, 'space-y-3')}>
          <h2 id="guests-empty-h" className="text-base font-semibold text-gray-900">No guests yet</h2>
          <p className="text-base text-gray-700">
            Next step: share the <NoBreak>sign-up</NoBreak> page so people can sign themselves up, or add a guest by hand.
            <NoBreak>{!data.signup ? (c.signupOpen ? nb(' Ask the event lead for the sign-up link.') : nb(' Sign-up opens when the event lead turns it on.')) : ''}</NoBreak>
          </p>
          <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
            {data.signup?.open && data.signup.publicUrl ? (
              <button type="button" className={cn(kit.primary, btn)} onClick={copySignup}><Copy className="h-4 w-4" aria-hidden /><span>Share the <NoBreak>sign-up</NoBreak> page</span></button>
            ) : !readOnly && data.signup ? (
              <button type="button" className={cn(kit.primary, btn)} onClick={() => setSettings(true)}><span>Share the <NoBreak>sign-up</NoBreak> page</span></button>
            ) : null}
            {!readOnly && data.canAdd && <button type="button" className={cn(kit.secondary, btn)} onClick={() => setAdding(true)}>Add a guest</button>}
          </div>
          {data.signup && !data.signup.open && <p className="text-sm text-gray-600"><NoBreak>Sign-up</NoBreak> is closed: open it in <NoBreak>Sign-up</NoBreak> settings, then copy the link.</p>}
        </section>
      ) : (
        <section aria-labelledby="guests-list-h" className={cn(kit.card, 'space-y-3')}>
          <h2 id="guests-list-h" className="sr-only">Guest list</h2>
          <div className="relative">
            <label htmlFor="guest-search" className="sr-only">Search guests by name</label>
            <Search className="pointer-events-none absolute left-3 top-3.5 h-5 w-5 text-gray-500" aria-hidden />
            <input id="guest-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name" className={cn(kit.input, 'pl-10')} />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter guests">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className="min-h-[44px] rounded-full border border-gray-300 px-3 text-sm font-semibold text-gray-800 aria-pressed:border-primary-700 aria-pressed:bg-primary-50 aria-pressed:text-primary-800"
              >
                <NoBreak>{f.label}</NoBreak>
              </button>
            ))}
          </div>
          <p className="text-sm text-gray-600" aria-live="polite">{list.length === 1 ? '1 guest' : `${list.length} guests`}</p>

          {/* 1200px and up: the table (below that the columns get too narrow, so cards) */}
          <div className="relative hidden overflow-x-auto min-[1200px]:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-gray-700">
                  <th scope="col" className="py-2 pr-3 font-semibold">Name</th>
                  <th scope="col" className="py-2 pr-3 font-semibold"><NoBreak>Under 18</NoBreak></th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Consent</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Status</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Signed up</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Checked in</th>
                  {full && <th scope="col" className="py-2 pr-3 font-semibold">Email or parent</th>}
                  {full && <th scope="col" className="py-2 pr-3 font-semibold">Phone</th>}
                </tr>
              </thead>
              <tbody>
                {list.map((g) => (
                  <tr key={g.id} className="border-b border-gray-100 align-top">
                    <th scope="row" className="py-2 pr-3 text-left font-normal">
                      {/* The name sits at the top of its 44px target, level with the other cells (QA F7). */}
                      <button type="button" className="inline-flex min-h-[44px] items-start whitespace-nowrap text-left font-semibold text-primary-700 underline-offset-2 hover:underline" onClick={(e) => { opener.current = e.currentTarget; setOpenId(g.id) }}>
                        {g.firstName} {g.lastName}
                      </button>
                    </th>
                    <td className="py-2 pr-3 text-gray-800">{g.isMinor ? 'Yes' : 'No'}</td>
                    <td className="py-2 pr-3"><ConsentCell g={g} /></td>
                    <td className="py-2 pr-3">
                      <Pill meta={GUEST_STATUS_META[g.status]} />{waitWords(g) ? <span className="ml-1 text-gray-600"><NoBreak>{waitWords(g)}</NoBreak></span> : null}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-gray-800">{fmtDay(g.signedUpOn, { short: true })}</td>
                    <td className="py-2 pr-3 text-gray-800">{g.checkedInAt ? fmtIsoInZone(g.checkedInAt, data.zone) : '—'}</td>
                    {full && (
                      <td className="max-w-[240px] py-2 pr-3 text-gray-800">
                        {/* One line, cut with "…"; the full value is in the title and the side panel. */}
                        <span className="block truncate" title={contactText(g) || undefined}>{contactText(g) || '—'}</span>
                        {g.cantEmailParent && <span className="block font-semibold text-red-700">▲ We can&apos;t email this parent. Call them</span>}
                      </td>
                    )}
                    {full && <td className="whitespace-nowrap py-2 pr-3 text-gray-800">{(g.isMinor ? g.parentPhone : g.phone) ?? '—'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Below 1200px: stacked cards */}
          <ul className="flex flex-col divide-y divide-gray-100 min-[1200px]:hidden">
            {list.map((g) => (
              <li key={g.id} className="py-3">
                <button type="button" className="min-h-[44px] text-left text-base font-semibold text-primary-700" onClick={(e) => { opener.current = e.currentTarget; setOpenId(g.id) }}>
                  {g.firstName} {g.lastName}
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-700">
                  {g.isMinor && <span><NoBreak>Under 18</NoBreak></span>}
                  <Pill meta={GUEST_STATUS_META[g.status]} />
                  {waitWords(g) ? <span className="text-gray-700"><NoBreak>{waitWords(g)}</NoBreak></span> : null}
                  {g.isMinor && <ConsentCell g={g} labelled />}
                  {g.checkedInAt && <span>Checked in</span>}
                </div>
                {full && (
                  <p className="mt-1 break-words text-sm text-gray-700 [overflow-wrap:anywhere]">{g.isMinor ? [g.parentName, g.parentEmail, g.parentPhone].filter(Boolean).join(' · ') : [g.email, g.phone].filter(Boolean).join(' · ')}</p>
                )}
                {full && g.cantEmailParent && <p className="text-sm font-semibold text-red-700">▲ We can&apos;t email this parent. Call them</p>}
              </li>
            ))}
          </ul>
          {list.length === 0 && <p className="text-base text-gray-700">No guests match this search or filter.</p>}
        </section>
      )}

      <GuestPanel
        guest={open}
        data={data}
        readOnly={readOnly}
        onClose={() => { setOpenId(null); requestAnimationFrame(() => opener.current?.focus()) }}
        onDone={() => router.refresh()}
      />
      {!readOnly && <AddGuestDialog planId={planId} open={adding} onOpenChange={setAdding} counts={c} canOverride={full} />}
      {!readOnly && <UploadGuestsDialog planId={planId} open={uploading} onOpenChange={setUploading} counts={c} />}
    </div>
  )
}

function GuestPanel({ guest: g, data, readOnly, onClose, onDone }: { guest: GuestRowDTO | null; data: GuestsClientData; readOnly: boolean; onClose: () => void; onDone: () => void }) {
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [confirm, setConfirm] = useState<'cancel' | 'erase' | null>(null)
  const [alsoChildren, setAlsoChildren] = useState(true)
  const history = g ? data.history.filter((h) => h.guestId === g.id) : []
  const byId = new Map(data.guests.map((x) => [x.id, x]))
  const groupWords = g ? waitGroupWords(g, data.groups ?? {}, byId) : null
  // An adult's under-18s from the same sign-up that can still be cancelled (QA N3).
  const children = g && !g.isMinor
    ? (data.groups?.[g.id] ?? []).map((id) => byId.get(id)).filter((x): x is GuestRowDTO => !!x && x.isMinor && x.status !== 'CANCELLED' && !x.checkedInAt)
    : []
  const childNames = children.map((x) => x.firstName)
  const withKids = alsoChildren && children.length > 0
  useEffect(() => { setAlsoChildren(true) }, [g?.id])

  function run(fn: () => Promise<{ ok: boolean; error?: string; data?: { url: string } }>, ok: string, close = false) {
    setMsg(null)
    start(async () => {
      const r = await fn()
      if (!r.ok) { setMsg({ text: r.error ?? 'Something went wrong.', ok: false }); return }
      if (r.data?.url) {
        await navigator.clipboard?.writeText(r.data.url).catch(() => undefined)
        setMsg({ text: `Copied. Read it out or text it to the parent: ${r.data.url}`, ok: true })
      } else setMsg({ text: ok, ok: true })
      setConfirm(null)
      onDone()
      if (close) onClose()
    })
  }

  const canConsent = !!g && g.isMinor && g.status === 'REGISTERED' && g.consent !== 'CONFIRMED'
  return (
    <Dialog open={!!g} onOpenChange={(o) => { if (!o) { setMsg(null); setConfirm(null); onClose() } }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        {g && (
          <>
            <DialogHeader>
              <DialogTitle>{g.firstName} {g.lastName}</DialogTitle>
              <DialogDescription>{SOURCE_WORD[g.source]} on {fmtDay(g.signedUpOn, { year: true })}</DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-1 gap-2 text-sm">
              <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Status:</dt><dd><Pill meta={GUEST_STATUS_META[g.status]} />{g.waitlistPosition ? ` #${g.waitlistPosition}` : ''}<NoBreak>{groupWords ? ` · ${groupWords}` : ''}</NoBreak></dd></div>
              <div className="flex flex-wrap gap-2"><dt className="text-gray-600"><NoBreak>Under 18</NoBreak>:</dt><dd className="text-gray-900">{g.isMinor ? 'Yes' : 'No'}</dd></div>
              {g.isMinor && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Parent consent:</dt><dd><ConsentCell g={g} /></dd></div>}
              {!g.isMinor && g.email && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Email:</dt><dd className="break-all text-gray-900">{g.email}</dd></div>}
              {!g.isMinor && g.phone && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Phone:</dt><dd className="text-gray-900">{g.phone}</dd></div>}
              {g.parentName && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Parent:</dt><dd className="text-gray-900">{g.parentName}</dd></div>}
              {g.parentEmail && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Parent email:</dt><dd className="break-all text-gray-900">{g.parentEmail}</dd></div>}
              {g.parentPhone && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Parent phone:</dt><dd className="text-gray-900">{g.parentPhone}</dd></div>}
              {g.cantEmailParent && <div className="font-semibold text-red-700">▲ We can&apos;t email this parent. Call them</div>}
              {g.pickupName && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Collected by:</dt><dd className="text-gray-900">{g.pickupName}</dd></div>}
              {g.photoConsent !== null && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Photos:</dt><dd className="text-gray-900">{g.photoConsent ? 'Yes' : 'No'}</dd></div>}
              {g.needs && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Needs:</dt><dd className="break-words text-gray-900"><NoBreak>{g.needs}</NoBreak></dd></div>}
              {g.checkedInAt && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Checked in:</dt><dd className="text-gray-900">{fmtIsoInZone(g.checkedInAt, data.zone)}{g.checkedInByName ? ` by ${g.checkedInByName}` : ''}</dd></div>}
              {g.checkedOutAt && <div className="flex flex-wrap gap-2"><dt className="text-gray-600">Signed out:</dt><dd className="text-gray-900">{fmtIsoInZone(g.checkedOutAt, data.zone)}</dd></div>}
            </dl>

            {!readOnly && g.status !== 'CANCELLED' && (
              <div className="flex flex-wrap gap-2 pt-2">
                {canConsent && g.parentEmail && !g.cantEmailParent && (
                  <button type="button" disabled={pending} className={kit.secondary} onClick={() => run(() => resendGuestConsent(g.id), 'Consent email sent. The old link no longer works.')}>Resend consent email</button>
                )}
                {canConsent && data.canCopyConsentLink && g.parentEmail && (
                  <button type="button" disabled={pending} className={kit.secondary} onClick={() => run(() => copyGuestConsentLink(g.id), 'Copied.')}>Copy consent link</button>
                )}
                {data.canAdd && confirm !== 'cancel' && <button type="button" className={kit.danger} onClick={() => setConfirm('cancel')}>Cancel place</button>}
                {data.canErase && confirm !== 'erase' && <button type="button" className={kit.danger} onClick={() => setConfirm('erase')}>Erase details</button>}
              </div>
            )}
            {!readOnly && g.status === 'CANCELLED' && data.canErase && confirm !== 'erase' && (
              <button type="button" className={kit.danger} onClick={() => setConfirm('erase')}>Erase details</button>
            )}
            {confirm && (
              <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3" role="group" aria-label="Confirm">
                <p className="text-sm text-red-900">
                  <NoBreak>{confirm === 'cancel'
                    ? `Cancel ${g.firstName}'s place? We email ${g.isMinor ? 'their parent' : 'them'}, and the first person on the waiting list gets the place.`
                    : `Erase ${g.firstName}'s details for good? This can't be undone.`}</NoBreak>
                </p>
                {confirm === 'cancel' && children.length > 0 && (
                  <label className="flex min-h-[44px] items-start gap-2.5 text-sm text-red-900">
                    <input type="checkbox" checked={alsoChildren} onChange={(e) => setAlsoChildren(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-red-700" />
                    <span>Also cancel <NoBreak>{placesOf(childNames)}</NoBreak> (<NoBreak>under 18</NoBreak>, signed up with {g.firstName})</span>
                  </label>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    className={kit.danger}
                    onClick={() => (confirm === 'cancel'
                      ? run(async () => {
                          const r = await cancelGuest(g.id, { withChildren: withKids })
                          return r.ok ? { ok: true } : r
                        }, withKids ? `Places cancelled: ${listWords([g.firstName, ...childNames])}.` : 'Place cancelled.')
                      : run(() => eraseGuest(g.id), 'Details erased.', true))}
                  >
                    {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}<NoBreak>{confirm === 'cancel' ? 'Yes, cancel the place' : 'Yes, erase'}</NoBreak>
                  </button>
                  <button type="button" className={kit.secondary} onClick={() => setConfirm(null)}>Go back</button>
                </div>
              </div>
            )}
            {msg && <p role={msg.ok ? 'status' : 'alert'} className={cn('break-all rounded-lg px-3 py-2 text-sm', msg.ok ? 'bg-green-50 text-green-800' : 'border border-red-200 bg-red-50 text-red-700')}><NoBreak>{msg.text}</NoBreak></p>}

            <div className="pt-2">
              <h3 className="text-sm font-semibold text-gray-900">Desk history</h3>
              {history.length === 0 ? (
                <p className="text-sm text-gray-600">Nothing yet.</p>
              ) : (
                <ul className="mt-1 space-y-1 text-sm text-gray-800">
                  {history.map((h, i) => (
                    <li key={i}>{fmtIsoInZone(h.at, data.zone)}: <NoBreak>{KIND_WORD[h.kind] ?? h.kind}</NoBreak><NoBreak>{OUTCOME_WORD[h.outcome] ?? ''}</NoBreak> · {h.byName}</li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
