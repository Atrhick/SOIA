/**
 * Guest list upload and export (SPEC P3-5). Pure and client-safe: the browser parses for the preview and the
 * server parses the same text again before saving. Tested in guests-csv.test.ts.
 *
 * - Columns are matched by header, case-insensitively: First name, Last name, Email, Phone, Under 18, Parent name,
 *   Parent email, Parent phone, Needs.
 * - Up to 2,000 rows and 1 MB. Each row is OK, Duplicate (same dedupeKey as an earlier row or an existing guest:
 *   skipped) or Error (reason + line number).
 * - An under-18's own email and phone are never kept (dropped from the row).
 * - Cells are stored as typed; a cell starting with = + - @ is escaped again on export (csvCell).
 */
import { z } from 'zod'
import type { CsvGuestRow, CsvImportPreview, GuestRowDTO } from './types'
import { GUEST_NAME_MAX, GUEST_NEEDS_MAX, dedupeKey, placesFree } from './guests'

export const CSV_MAX_ROWS = 2000
export const CSV_MAX_BYTES = 1024 * 1024

export const CSV_HEADERS = ['First name', 'Last name', 'Email', 'Phone', 'Under 18', 'Parent name', 'Parent email', 'Parent phone', 'Needs'] as const

export const SAMPLE_CSV = [
  CSV_HEADERS.join(','),
  'Ana,Lopez,ana@example.com,+1 702 555 0101,no,,,,Vegetarian',
  'Jordan,Reed,,,yes,Sam Reed,sam.reed@example.com,+1 702 555 0102,',
  'Kai,Moss,,,yes,,,,',
].join('\r\n')

type Key = 'firstName' | 'lastName' | 'email' | 'phone' | 'isMinor' | 'parentName' | 'parentEmail' | 'parentPhone' | 'needs'

const HEADER_KEYS: Record<string, Key> = {
  'first name': 'firstName', firstname: 'firstName', first: 'firstName',
  'last name': 'lastName', lastname: 'lastName', surname: 'lastName', last: 'lastName',
  email: 'email', 'email address': 'email', 'e-mail': 'email',
  phone: 'phone', 'phone number': 'phone', mobile: 'phone',
  'under 18': 'isMinor', 'under-18': 'isMinor', under18: 'isMinor', minor: 'isMinor',
  'parent name': 'parentName', 'parent or guardian name': 'parentName', 'guardian name': 'parentName',
  'parent email': 'parentEmail', 'parent or guardian email': 'parentEmail', 'guardian email': 'parentEmail',
  'parent phone': 'parentPhone', 'parent or guardian phone': 'parentPhone', 'guardian phone': 'parentPhone',
  needs: 'needs', 'access or dietary needs': 'needs', notes: 'needs',
}

const normHeader = (h: string) => h.replace(/^﻿/, '').trim().toLowerCase().replace(/[_]+/g, ' ').replace(/\s+/g, ' ')

/** RFC 4180-ish: commas, double quotes ("" inside quotes), CRLF or LF. Returns rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

/** yes/no/true/false/1/0/y/n (any case). Empty = no. Anything else = null (an error). */
export function parseYesNo(v: string): boolean | null {
  const s = v.trim().toLowerCase()
  if (s === '' || ['no', 'n', 'false', '0'].includes(s)) return false
  if (['yes', 'y', 'true', '1'].includes(s)) return true
  return null
}

const isEmail = (v: string) => z.string().email().safeParse(v).success
const phoneOk = (v: string) => { const d = v.replace(/\D/g, '').length; return d >= 7 && d <= 15 }

/**
 * Parses and checks an upload. `existingKeys` = dedupeKeys already on the plan (not cancelled). `minorsError` =
 * minorsAllowedOnPlan's text (under-18 rows become errors) or null. `capacity` / `registered` say how many OK rows
 * go on the waiting list.
 */
export function buildCsvPreview(
  text: string,
  opts: { existingKeys: Set<string> | string[]; capacity: number | null; registered: number; minorsError: string | null; waiting?: number }
): CsvImportPreview & { fatal: string | null } {
  const empty = { rows: [], ok: 0, errors: 0, duplicates: 0, toWaitlist: 0 }
  if (new TextEncoder().encode(text).length > CSV_MAX_BYTES) return { ...empty, fatal: 'This file is bigger than 1 MB. Split it into smaller files.' }
  // Line numbers count the header as line 1; blank lines are skipped but still counted.
  const table = parseCsv(text).map((cells, i) => ({ cells, line: i + 1 })).filter((r) => r.cells.some((c) => c.trim() !== ''))
  if (!table.length) return { ...empty, fatal: 'This file is empty.' }
  const header = table[0].cells.map((h) => HEADER_KEYS[normHeader(h)] ?? null)
  if (!header.includes('firstName') || !header.includes('lastName')) {
    return { ...empty, fatal: 'The first row must name the columns, with at least "First name" and "Last name". Download the sample file to see the layout.' }
  }
  const body = table.slice(1)
  if (body.length > CSV_MAX_ROWS) return { ...empty, fatal: `This file has ${body.length} rows. Upload up to ${CSV_MAX_ROWS.toLocaleString('en-US')} at a time.` }

  const existing = opts.existingKeys instanceof Set ? opts.existingKeys : new Set(opts.existingKeys)
  const seen = new Set<string>()
  const rows: CsvGuestRow[] = []
  for (const { cells, line } of body) {
    const get = (k: Key) => {
      const i = header.indexOf(k)
      return i >= 0 ? (cells[i] ?? '').trim() : ''
    }
    const minorRaw = get('isMinor')
    const minor = parseYesNo(minorRaw)
    const isMinor = minor === true
    const row: CsvGuestRow = {
      line,
      firstName: get('firstName'),
      lastName: get('lastName'),
      email: isMinor ? null : get('email').toLowerCase() || null,
      phone: isMinor ? null : get('phone') || null,
      isMinor,
      parentName: isMinor ? get('parentName') || null : null,
      parentEmail: isMinor ? get('parentEmail').toLowerCase() || null : null,
      parentPhone: isMinor ? get('parentPhone') || null : null,
      needs: get('needs') || null,
      error: null,
      duplicate: false,
    }
    const errs: string[] = []
    if (!row.firstName) errs.push('First name is missing')
    if (!row.lastName) errs.push('Last name is missing')
    if (row.firstName.length > GUEST_NAME_MAX || row.lastName.length > GUEST_NAME_MAX) errs.push(`Names must be under ${GUEST_NAME_MAX} characters`)
    if (minor === null) errs.push(`"Under 18" must be yes or no, not "${minorRaw.slice(0, 20)}"`)
    if (row.email && !isEmail(row.email)) errs.push('Email is not a valid address')
    if (row.phone && !phoneOk(row.phone)) errs.push('Phone is not a full number')
    if (row.parentEmail && !isEmail(row.parentEmail)) errs.push('Parent email is not a valid address')
    if (row.parentPhone && !phoneOk(row.parentPhone)) errs.push('Parent phone is not a full number')
    if (row.needs && row.needs.length > GUEST_NEEDS_MAX) errs.push(`Needs must be under ${GUEST_NEEDS_MAX} characters`)
    if (isMinor && opts.minorsError) errs.push(opts.minorsError)
    row.error = errs.length ? errs.join('. ') : null
    if (!row.error) {
      const key = dedupeKey(row)
      if (key && (seen.has(key) || existing.has(key))) row.duplicate = true
      if (key) seen.add(key)
    }
    rows.push(row)
  }
  const ok = rows.filter((r) => !r.error && !r.duplicate).length
  const free = placesFree(opts.capacity, opts.registered)
  return {
    rows,
    ok,
    errors: rows.filter((r) => r.error).length,
    duplicates: rows.filter((r) => !r.error && r.duplicate).length,
    // With people already waiting, new rows queue behind them (nobody skips the waiting list).
    toWaitlist: free === null ? 0 : (opts.waiting ?? 0) > 0 ? ok : Math.max(0, ok - free),
    fatal: null,
  }
}

/** One CSV cell: formula-looking values get a leading apostrophe; quotes when needed. */
export function csvCell(v: string | number | boolean | null | undefined): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const yesNo = (b: boolean | null) => (b === null ? '' : b ? 'yes' : 'no')

/** The export (FULL only): the upload columns plus status, consent and check-in. */
export function guestsToCsv(rows: GuestRowDTO[]): string {
  const head = [...CSV_HEADERS, 'Status', 'Consent', 'Pickup adult', 'Photos', 'Signed up', 'Checked in']
  const lines = rows.map((g) =>
    [
      g.firstName, g.lastName, g.email, g.phone, yesNo(g.isMinor), g.parentName, g.parentEmail, g.parentPhone, g.needs,
      g.status, g.consent, g.pickupName, yesNo(g.photoConsent), g.signedUpOn, g.checkedInAt ?? '',
    ].map(csvCell).join(',')
  )
  return [head.map(csvCell).join(','), ...lines].join('\r\n')
}
