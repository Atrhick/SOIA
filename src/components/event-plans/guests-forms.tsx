'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Download, Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addGuest, importGuestCsv, previewGuestCsv, saveSignupSettings } from '@/lib/actions/event-plan-guests'
import { buildCsvPreview, CSV_MAX_BYTES, SAMPLE_CSV } from '@/lib/event-plans/guests-csv'
import { CONSENT_META, freePlacesWords as freeWords, waitReason } from '@/lib/event-plans/guests'
import type { CsvImportPreview, GuestCountsDTO, SignupSettingsDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

const small = 'text-sm text-gray-600'

/** "1 guest", "3 guests" (QA F5: never "1 guests"). */
const guestsWord = (n: number) => `${n} ${n === 1 ? 'guest' : 'guests'}`

function FieldError({ id, text }: { id: string; text: string | null }) {
  return text ? <p id={id} className="mt-1 text-sm font-medium text-red-700"><NoBreak>{text}</NoBreak></p> : null
}

function Banner({ text }: { text: string | null }) {
  return text ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{text}</NoBreak></p> : null
}

// ---------------------------------------------------------------------------
// Sign-up settings (admin, event lead)
// ---------------------------------------------------------------------------

export function SignupSettingsPanel({ planId, signup, onClose, onSaved }: { planId: string; signup: SignupSettingsDTO; onClose: () => void; onSaved?: (open: boolean) => void }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<{ text: string; field: string | null } | null>(null)
  const [open, setOpen] = useState(signup.open)
  const [capacity, setCapacity] = useState(signup.capacity?.toString() ?? '')
  const [closesOn, setClosesOn] = useState(signup.closesOn ?? '')
  const [intro, setIntro] = useState(signup.intro ?? '')
  const [priceNote, setPriceNote] = useState(signup.priceNote ?? '')
  const [minorsWelcome, setMinorsWelcome] = useState(signup.minorsWelcome)
  const errFor = (f: string) => (error?.field === f ? error.text : null)

  function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const cap = capacity.trim() ? Number(capacity) : null
    if (cap !== null && (!Number.isInteger(cap) || cap < 1)) {
      setError({ text: 'Places must be a whole number, 1 or more, or empty for no limit', field: 'capacity' })
      document.getElementById('su-capacity')?.focus()
      return
    }
    start(async () => {
      const r = await saveSignupSettings(planId, { open, capacity: cap, closesOn: closesOn || null, intro: intro || null, priceNote: priceNote || null, minorsWelcome })
      if (!r.ok) {
        const field = 'field' in r ? (r.field as string | undefined) ?? null : null
        setError({ text: r.error, field })
        if (field) document.getElementById(`su-${field}`)?.focus()
        return
      }
      router.refresh()
      onSaved?.(open)
      onClose()
    })
  }

  return (
    <section aria-labelledby="su-h" className={cn(kit.card, 'space-y-4')}>
      <h2 id="su-h" className="text-base font-semibold text-gray-900"><NoBreak>Sign-up</NoBreak> settings</h2>
      {signup.approval === 'WAITING' && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">◆ Waiting for an admin to approve this page</p>
      )}
      {signup.approval === 'APPROVED' && <p className="text-sm text-green-700">● Approved by an admin</p>}
      <form onSubmit={save} className="space-y-4" noValidate>
        <label className="flex min-h-[44px] items-center gap-2.5 text-base text-gray-900">
          <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} className="h-5 w-5 accent-primary-700" />
          <span><NoBreak>Sign-up</NoBreak> is open</span>
        </label>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="su-capacity" className={kit.label}>Places</label>
            <input id="su-capacity" inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} className={kit.input}
              aria-invalid={!!errFor('capacity') || undefined} aria-describedby={errFor('capacity') ? 'su-capacity-err' : 'su-capacity-hint'} />
            <p id="su-capacity-hint" className={kit.hint}>Empty = no limit and no waiting list.</p>
            <FieldError id="su-capacity-err" text={errFor('capacity')} />
          </div>
          <div className="min-w-0">
            <label htmlFor="su-closesOn" className={kit.label}>Closing day (optional)</label>
            <input id="su-closesOn" type="date" value={closesOn} onChange={(e) => setClosesOn(e.target.value)} className={kit.input}
              aria-invalid={!!errFor('closesOn') || undefined} aria-describedby={errFor('closesOn') ? 'su-closesOn-err' : 'su-closesOn-hint'} />
            <p id="su-closesOn-hint" className={kit.hint}>Empty = closes when the event starts.</p>
            <FieldError id="su-closesOn-err" text={errFor('closesOn')} />
          </div>
        </div>
        <div>
          <label htmlFor="su-intro" className={kit.label}>Intro for guests</label>
          <textarea id="su-intro" rows={3} maxLength={2000} value={intro} onChange={(e) => setIntro(e.target.value)} className={kit.textarea}
            aria-invalid={!!errFor('intro') || undefined} aria-describedby={errFor('intro') ? 'su-intro-err' : 'su-intro-hint'} />
          <p id="su-intro-hint" className={kit.hint}>Public text. The event&apos;s own description is never shown on the page.</p>
          <FieldError id="su-intro-err" text={errFor('intro')} />
        </div>
        <div>
          <label htmlFor="su-priceNote" className={kit.label}>Price note (optional)</label>
          <input id="su-priceNote" maxLength={200} value={priceNote} onChange={(e) => setPriceNote(e.target.value)} placeholder={`Adults $25, paid at the door · under-18 places are free`} className={kit.input}
            aria-invalid={!!errFor('priceNote') || undefined} aria-describedby={errFor('priceNote') ? 'su-priceNote-err' : undefined} />
          <FieldError id="su-priceNote-err" text={errFor('priceNote')} />
        </div>
        <label className="flex min-h-[44px] items-center gap-2.5 text-base text-gray-900">
          <input type="checkbox" checked={minorsWelcome} onChange={(e) => setMinorsWelcome(e.target.checked)} className="h-5 w-5 accent-primary-700" />
          <span><NoBreak>Under-18s</NoBreak> welcome</span>
        </label>
        {signup.publicUrl && (
          <div className="space-y-1">
            <p className="text-sm font-semibold text-gray-900"><NoBreak>Sign-up</NoBreak> link</p>
            <p className="break-all rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-800">{signup.publicUrl}</p>
            <a href={signup.publicUrl} target="_blank" rel="noreferrer" className={kit.quiet}>Preview the page</a>
          </div>
        )}
        <Banner text={error && !error.field ? error.text : null} />
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={pending} className={kit.primary}>{pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Save settings</button>
          <button type="button" onClick={onClose} className={kit.secondary}>Close</button>
        </div>
      </form>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Add guest
// ---------------------------------------------------------------------------

const ADD_FIELDS = ['firstName', 'lastName', 'isMinor', 'email', 'phone', 'parentName', 'parentEmail', 'parentPhone', 'needs', 'overCapacity'] as const

/**
 * `canOverride`: FULL access only (the server refuses the tick for anyone else, QA N1). When the new guest would
 * wait (no free place, or a free place but people already waiting), the dialog says so before saving (QA F5).
 */
export function AddGuestDialog({ planId, open, onOpenChange, counts, canOverride }: { planId: string; open: boolean; onOpenChange: (o: boolean) => void; counts: GuestCountsDTO; canOverride: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [isMinor, setIsMinor] = useState(false)
  const [error, setError] = useState<{ text: string; field: string | null } | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const wait = waitReason(counts)
  const errFor = (f: string) => (error?.field === f ? error.text : null)
  const aria = (f: string) => ({ 'aria-invalid': error?.field === f ? true : undefined, 'aria-describedby': error?.field === f ? `ag-${f}-err` : undefined })

  useEffect(() => {
    if (!open) { setError(null); setDone(null); setIsMinor(false) }
  }, [open])

  /** A stale error (or the last "Added.") goes as soon as the person changes anything. */
  function onFormChange(e: React.FormEvent<HTMLFormElement>) {
    const id = (e.target as HTMLElement).id ?? ''
    setDone(null)
    setError((err) => (!err ? err : !err.field || `ag-${err.field}` === id ? null : err))
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const s = (k: string) => String(fd.get(k) ?? '')
    setError(null)
    start(async () => {
      const r = await addGuest(planId, {
        firstName: s('firstName'), lastName: s('lastName'), isMinor,
        email: isMinor ? '' : s('email'), phone: isMinor ? '' : s('phone'),
        parentName: isMinor ? s('parentName') : '', parentEmail: isMinor ? s('parentEmail') : '', parentPhone: isMinor ? s('parentPhone') : '',
        needs: s('needs'), sendConsentNow: fd.get('sendConsentNow') === 'on', overCapacity: fd.get('overCapacity') === 'on',
      })
      if (!r.ok) {
        const field = 'field' in r && r.field && (ADD_FIELDS as readonly string[]).includes(r.field.split('.')[0]) ? r.field.split('.')[0] : null
        setError({ text: r.error, field })
        document.getElementById(field ? `ag-${field}` : 'ag-error')?.focus()
        return
      }
      router.refresh()
      setDone(r.data?.status === 'WAITLISTED' ? 'Added to the waiting list.' : 'Added.')
      ;(e.target as HTMLFormElement).reset()
      setIsMinor(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add guest</DialogTitle>
          <DialogDescription><NoBreak>Under-18s</NoBreak> need a parent&apos;s OK through the email link before they can be checked in.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} onChange={onFormChange} noValidate className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="ag-firstName" className={kit.label}>First name</label>
              <input id="ag-firstName" name="firstName" maxLength={60} className={kit.input} {...aria('firstName')} />
              <FieldError id="ag-firstName-err" text={errFor('firstName')} />
            </div>
            <div className="min-w-0">
              <label htmlFor="ag-lastName" className={kit.label}>Last name</label>
              <input id="ag-lastName" name="lastName" maxLength={60} className={kit.input} {...aria('lastName')} />
              <FieldError id="ag-lastName-err" text={errFor('lastName')} />
            </div>
          </div>
          <div>
            <label className="flex min-h-[44px] items-center gap-2.5 text-base text-gray-900">
              <input id="ag-isMinor" type="checkbox" checked={isMinor} onChange={(e) => { setIsMinor(e.target.checked); setError(null) }} className="h-5 w-5 accent-primary-700" {...aria('isMinor')} />
              <NoBreak>Under 18</NoBreak>
            </label>
            <FieldError id="ag-isMinor-err" text={errFor('isMinor')} />
          </div>
          {!isMinor ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="ag-email" className={kit.label}>Email (optional)</label>
                <input id="ag-email" name="email" type="email" maxLength={200} placeholder="name@example.com" className={kit.input} {...aria('email')} />
                <FieldError id="ag-email-err" text={errFor('email')} />
              </div>
              <div className="min-w-0">
                <label htmlFor="ag-phone" className={kit.label}>Phone (optional)</label>
                <input id="ag-phone" name="phone" type="tel" maxLength={40} className={kit.input} {...aria('phone')} />
                <FieldError id="ag-phone-err" text={errFor('phone')} />
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor="ag-parentName" className={kit.label}>Parent or guardian&apos;s name (needed with an email)</label>
                  <input id="ag-parentName" name="parentName" maxLength={120} className={kit.input} {...aria('parentName')} />
                  <FieldError id="ag-parentName-err" text={errFor('parentName')} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="ag-parentEmail" className={kit.label}>Parent or guardian&apos;s email (optional)</label>
                  <input id="ag-parentEmail" name="parentEmail" type="email" maxLength={200} placeholder="name@example.com" className={kit.input} {...aria('parentEmail')} />
                  <FieldError id="ag-parentEmail-err" text={errFor('parentEmail')} />
                </div>
              </div>
              <div>
                <label htmlFor="ag-parentPhone" className={kit.label}>Parent or guardian&apos;s phone (optional)</label>
                <input id="ag-parentPhone" name="parentPhone" type="tel" maxLength={40} className={kit.input} {...aria('parentPhone')} />
                <FieldError id="ag-parentPhone-err" text={errFor('parentPhone')} />
              </div>
              <label className="flex min-h-[44px] items-center gap-2.5 text-base text-gray-900">
                <input type="checkbox" name="sendConsentNow" defaultChecked className="h-5 w-5 accent-primary-700" />
                Send the consent request now
              </label>
              <p className={small}>With no parent email, they show &quot;Consent missing ▲&quot; until a parent confirms.</p>
            </>
          )}
          <div>
            <label htmlFor="ag-needs" className={kit.label}>Anything we should know? (access, dietary)</label>
            <textarea id="ag-needs" name="needs" rows={2} maxLength={300} className={kit.textarea} {...aria('needs')} />
            <FieldError id="ag-needs-err" text={errFor('needs')} />
          </div>
          {wait && (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
              <p id="ag-wait" className="text-sm text-amber-900">
                <NoBreak>{wait === 'BEHIND'
                  ? `◷ This guest will go on the waiting list: ${freeWords(counts)}, but ${counts.waitlisted === 1 ? '1 person is' : `${counts.waitlisted} people are`} already waiting.`
                  : '◷ This guest will go on the waiting list: the event is full.'}</NoBreak>
              </p>
              {canOverride && (
                <label className="flex min-h-[44px] items-center gap-2.5 text-base text-gray-900">
                  <input id="ag-overCapacity" type="checkbox" name="overCapacity" className="h-5 w-5 flex-none accent-primary-700" aria-invalid={errFor('overCapacity') ? true : undefined} aria-describedby={errFor('overCapacity') ? 'ag-overCapacity-err' : 'ag-wait'} />
                  <NoBreak>{wait === 'BEHIND' ? 'Give them a place now, ahead of the waiting list' : 'Add even though the event is full'}</NoBreak>
                </label>
              )}
              <FieldError id="ag-overCapacity-err" text={errFor('overCapacity')} />
            </div>
          )}
          {error && !error.field && <p id="ag-error" tabIndex={-1} role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{error.text}</NoBreak></p>}
          {done && <p role="status" className="text-sm font-semibold text-green-700"><NoBreak>{done}</NoBreak></p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={kit.primary}>{pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Add guest</button>
            <button type="button" onClick={() => onOpenChange(false)} className={kit.secondary}>Close</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Upload a spreadsheet
// ---------------------------------------------------------------------------

export function UploadGuestsDialog({ planId, open, onOpenChange, counts }: { planId: string; open: boolean; onOpenChange: (o: boolean) => void; counts?: GuestCountsDTO }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [preview, setPreview] = useState<CsvImportPreview | null>(null)
  const [sendConsent, setSendConsent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) { setFile(null); setPreview(null); setError(null); setDone(null); setSendConsent(false) }
  }, [open])

  async function onFile(f: File | undefined) {
    setError(null); setPreview(null); setDone(null)
    if (!f) return
    if (f.size > CSV_MAX_BYTES) { setError('This file is bigger than 1 MB. Split it into smaller files.'); return }
    const text = await f.text()
    // Quick check in the browser; the server parses again and is the one that counts.
    const local = buildCsvPreview(text, { existingKeys: [], capacity: null, registered: 0, minorsError: null })
    if (local.fatal) { setError(local.fatal); return }
    setFile({ name: f.name, text })
    start(async () => {
      const r = await previewGuestCsv(planId, { fileName: f.name, text })
      if (!r.ok) setError(r.error)
      else setPreview(r.data ?? null)
    })
  }

  function confirm() {
    if (!file) return
    start(async () => {
      const r = await importGuestCsv(planId, { fileName: file.name, text: file.text, sendConsent })
      if (!r.ok) { setError(r.error); return }
      router.refresh()
      const skipped = r.data?.skipped ?? 0
      setDone(`Added ${guestsWord(r.data?.added ?? 0)}${r.data?.waitlisted ? ` (${r.data.waitlisted} on the waiting list)` : ''}. ${skipped === 1 ? '1 row' : `${skipped} rows`} skipped.`)
      setPreview(null)
      setFile(null)
    })
  }

  const sampleHref = `data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Upload a spreadsheet</DialogTitle>
          <DialogDescription>A CSV file, up to 2,000 rows. Nothing is saved until you confirm.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <p className={small}>Columns: First name, Last name, Email, Phone, <NoBreak>Under 18</NoBreak> (yes/no), Parent name, Parent email, Parent phone, Needs.</p>
          <a href={sampleHref} download="guest-list-sample.csv" className={kit.quiet}><Download className="h-4 w-4" aria-hidden />Download the sample file</a>
          <div>
            <label htmlFor="up-file" className={kit.label}>CSV file</label>
            <input ref={inputRef} id="up-file" type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-base text-gray-900" />
          </div>
          {pending && !preview && <p className={small} role="status">Checking the file…</p>}
          {preview && (
            <div className="space-y-3">
              <p className="text-base text-gray-900" role="status">
                {preview.ok} to add · {preview.duplicates === 1 ? '1 duplicate' : `${preview.duplicates} duplicates`} (skipped) · <NoBreak>{preview.errors}</NoBreak> with errors (skipped)
                <NoBreak>{preview.toWaitlist > 0
                  // With people already waiting, new rows queue behind them even when a place is free (QA F5).
                  ? ` · ${preview.toWaitlist} ${preview.toWaitlist === 1 ? 'goes' : 'go'} on the waiting list (${counts && counts.waitlisted > 0 ? 'behind the people already on the waiting list' : 'the event is full'})`
                  : ''}</NoBreak>
              </p>
              <div className="relative max-h-72 overflow-auto rounded-lg border border-gray-200">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-gray-50">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-semibold text-gray-700">Line</th>
                      <th scope="col" className="px-3 py-2 text-left font-semibold text-gray-700">Name</th>
                      <th scope="col" className="px-3 py-2 text-left font-semibold text-gray-700">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.line} className="border-t border-gray-100 align-top">
                        <td className="px-3 py-2 tabular-nums text-gray-700"><NoBreak>{r.line}</NoBreak></td>
                        <td className="break-words px-3 py-2 text-gray-900">
                          {r.firstName} {r.lastName}
                          {r.isMinor && !r.error && (sendConsent && r.parentEmail
                            ? <span className="ml-1 whitespace-nowrap font-semibold text-amber-700">{CONSENT_META.PENDING.shape} <NoBreak>{CONSENT_META.PENDING.word}</NoBreak></span>
                            : <span className="ml-1 whitespace-nowrap font-semibold text-red-700">{CONSENT_META.MISSING.shape} <NoBreak>{CONSENT_META.MISSING.word}</NoBreak></span>)}
                        </td>
                        <td className="px-3 py-2">
                          {r.error ? <span className="text-red-700">▲ Error: <NoBreak>{r.error}</NoBreak></span> : r.duplicate ? <span className="text-gray-700">Duplicate (skipped)</span> : <span className="text-green-700">✓ OK</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <label className="flex min-h-[44px] items-center gap-2.5 text-base text-gray-900">
                <input type="checkbox" checked={sendConsent} onChange={(e) => setSendConsent(e.target.checked)} className="h-5 w-5 accent-primary-700" />
                <span>Email parents of <NoBreak>under-18s</NoBreak> to confirm now</span>
              </label>
              <button type="button" disabled={pending || preview.ok === 0} onClick={confirm} className={kit.primary}>
                {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Add {guestsWord(preview.ok)}
              </button>
            </div>
          )}
          <Banner text={error} />
          {done && <p role="status" className="text-sm font-semibold text-green-700"><NoBreak>{done}</NoBreak></p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
