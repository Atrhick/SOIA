import { describe, expect, it } from 'vitest'
import { CSV_MAX_ROWS, SAMPLE_CSV, buildCsvPreview, csvCell, guestsToCsv, parseCsv, parseYesNo } from './guests-csv'
import type { GuestRowDTO } from './types'

const base = { existingKeys: new Set<string>(), capacity: null, registered: 0, minorsError: null }

describe('parseCsv', () => {
  it('handles quotes, commas inside quotes and CRLF', () => {
    expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3')).toEqual([['a', 'b, c', 'd "e"'], ['1', '2', '3']])
  })
})

describe('headers and yes/no', () => {
  it('matches headers case-insensitively in any order', () => {
    const p = buildCsvPreview('LAST NAME,first name,EMAIL\nLopez,Ana,ana@example.com', base)
    expect(p.fatal).toBeNull()
    expect(p.rows[0]).toMatchObject({ firstName: 'Ana', lastName: 'Lopez', email: 'ana@example.com' })
  })
  it('refuses a file without name columns', () => {
    expect(buildCsvPreview('Email\nana@example.com', base).fatal).toMatch(/First name/)
  })
  it('parses yes/no/true/false/1/0/Y/N', () => {
    for (const v of ['yes', 'Y', 'TRUE', '1']) expect(parseYesNo(v)).toBe(true)
    for (const v of ['no', 'n', 'False', '0', '']) expect(parseYesNo(v)).toBe(false)
    expect(parseYesNo('maybe')).toBeNull()
  })
  it('reads the sample file cleanly', () => {
    const p = buildCsvPreview(SAMPLE_CSV, base)
    expect(p.errors).toBe(0)
    expect(p.ok).toBe(3)
  })
})

describe('row errors, duplicates and limits', () => {
  it('reports errors with the line number (header = line 1, blank lines counted)', () => {
    const p = buildCsvPreview('First name,Last name,Under 18,Email\nAna,Lopez,no,ana@example.com\n\n,Moss,no,\nKai,Moss,maybe,', base)
    expect(p.rows.map((r) => [r.line, r.error !== null])).toEqual([[2, false], [4, true], [5, true]])
    expect(p.rows[1].error).toMatch(/First name/)
    expect(p.rows[2].error).toMatch(/Under 18/)
    expect(p.errors).toBe(2)
  })
  it('marks duplicates within the file and against existing guests', () => {
    const csv = 'First name,Last name,Email\nAna,Lopez,ana@example.com\nAna,L,ANA@example.com\nBo,Li,bo@example.com'
    const p = buildCsvPreview(csv, { ...base, existingKeys: new Set(['bo@example.com']) })
    expect(p.rows.map((r) => r.duplicate)).toEqual([false, true, true])
    expect(p.ok).toBe(1)
    expect(p.duplicates).toBe(2)
  })
  it('drops an under-18 own email and phone; with no parent email they will be MISSING', () => {
    const p = buildCsvPreview('First name,Last name,Under 18,Email,Phone,Parent email\nJo,Reed,yes,jo@example.com,7025550100,', base)
    expect(p.rows[0]).toMatchObject({ isMinor: true, email: null, phone: null, parentEmail: null, error: null })
  })
  it('turns under-18 rows into errors when the plan cannot take under-18s yet', () => {
    const p = buildCsvPreview('First name,Last name,Under 18\nJo,Reed,yes\nAna,Lopez,no', { ...base, minorsError: 'Set a safeguarding lead first.' })
    expect(p.rows[0].error).toMatch(/safeguarding lead/)
    expect(p.rows[1].error).toBeNull()
  })
  it('counts rows that go on the waiting list', () => {
    const p = buildCsvPreview('First name,Last name\nA,A\nB,B\nC,C', { ...base, capacity: 10, registered: 9 })
    expect(p.toWaitlist).toBe(2)
  })
  it('refuses more than 2,000 rows', () => {
    const csv = ['First name,Last name', ...Array.from({ length: CSV_MAX_ROWS + 1 }, (_, i) => `A${i},B`)].join('\n')
    expect(buildCsvPreview(csv, base).fatal).toMatch(/2,000/)
  })
})

describe('formula-looking cells', () => {
  it('stores them as typed and escapes them on export', () => {
    const p = buildCsvPreview('First name,Last name\n"=HYPERLINK(""http://x"",""y"")",Lopez', base)
    expect(p.rows[0].firstName).toBe('=HYPERLINK("http://x","y")')
    expect(csvCell('=1+2')).toBe("'=1+2")
    expect(csvCell('+1 702')).toBe("'+1 702")
    expect(csvCell('-x')).toBe("'-x")
    expect(csvCell('@x')).toBe("'@x")
    expect(csvCell('a,b')).toBe('"a,b"')
    const row = { firstName: '=HYPERLINK("x")', lastName: 'L', isMinor: false } as unknown as GuestRowDTO
    expect(guestsToCsv([row]).split('\r\n')[1].startsWith(`"'=HYPERLINK(""x"")"`)).toBe(true)
  })
})
