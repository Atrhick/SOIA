import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NoBreak, nb } from './no-break'

const html = (text: string) => renderToStaticMarkup(createElement(NoBreak, null, text))
/** The text a browser shows: tags dropped, the few entities React escapes turned back. */
const textOf = (markup: string) =>
  markup.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const spans = (markup: string) => Array.from(markup.matchAll(/<span class="whitespace-nowrap">([^<]*)<\/span>/g), (m) => m[1])

describe('NoBreak', () => {
  const cases: [string, string[]][] = [
    ['From the event sign-up', ['sign-up']],
    ["Leads set their team's status at the check-in", ['check-in']],
    ['Walk-up re-check-in', ['Walk-up', 're-check-in']],
    ['No under-18s yet', ['under-18s']],
    ["No, I'm under 18", ['under 18']],
    ['Under 18 guests: 3', ['Under 18']],
    ['Day 2-3, then sign-ups close', ['sign-ups']],
    ['Record the sign-out, then check the sign-outs', ['sign-out', 'sign-outs']],
    ['Sign-out time', ['Sign-out']],
    // Typed hyphenated words are not kept whole (QA E3): they wrap normally.
    ['Send thank-you notes about the save-the-date', []],
    ["under-18's place", ["under-18's"]],
  ]
  it.each(cases)('keeps the text of %j and wraps the right words', (text, wrapped) => {
    const out = html(text)
    expect(textOf(out)).toBe(text)
    expect(spans(out).map((s) => textOf(s))).toEqual(wrapped)
  })

  it('keeps a plain hyphen and a normal space (no invisible characters)', () => {
    const out = html('under-18 and under 18')
    for (const code of [0x2060, 0x2011, 0xa0]) expect(out).not.toContain(String.fromCharCode(code))
    expect(textOf(out).includes('under-18')).toBe(true)
  })

  it('leaves text without hyphenated words alone', () => {
    expect(nb('Break - 15 min')).toBe('Break - 15 min')
    expect(nb('thunder 18 times')).toBe('thunder 18 times')
    expect(nb('under 180 people')).toBe('under 180 people')
    expect(nb('-')).toBe('-')
    expect(nb('')).toBe('')
    expect(nb(null)).toBeNull()
  })

  it('keeps "under 18" over a run of spaces as written', () => {
    const out = html('under   18s')
    expect(textOf(out)).toBe('under   18s')
    expect(spans(out)).toEqual(['under   18s'])
  })

  it('renders non-string children as they are', () => {
    const out = renderToStaticMarkup(createElement(NoBreak, null, createElement('b', null, 'sign-up')))
    expect(out).toBe('<b>sign-up</b>')
  })
})
