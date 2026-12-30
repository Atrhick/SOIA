/**
 * How terms text is shown (Join, the parent's approval page, Role Settings preview). Pure and browser-safe;
 * tested in terms-format.test.ts. Format: "## " = a heading (the numbered sections), "- " or "* " = a bullet,
 * **bold** inside any line, a blank line ends a paragraph. Older terms saved as plain text keep their lines.
 * Stars are never shown: an unmatched "**" is dropped.
 */
export type TermsSpan = { text: string; bold?: boolean }
export type TermsBlock =
  | { kind: 'heading'; spans: TermsSpan[] }
  | { kind: 'bullets'; items: TermsSpan[][] }
  | { kind: 'para'; lines: TermsSpan[][] }

export function termsSpans(line: string): TermsSpan[] {
  const out: TermsSpan[] = []
  for (const part of line.split(/(\*\*[^*\n]+?\*\*)/)) {
    if (!part) continue
    if (/^\*\*[^*\n]+?\*\*$/.test(part)) out.push({ text: part.slice(2, -2), bold: true })
    else {
      const text = part.replace(/\*\*/g, '')
      if (text) out.push({ text })
    }
  }
  return out
}

export function parseTermsText(body: string): TermsBlock[] {
  const out: TermsBlock[] = []
  for (const raw of String(body ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    const last = out[out.length - 1]
    if (!line) { out.push({ kind: 'para', lines: [] }); continue }
    if (/^#{1,3} /.test(line)) out.push({ kind: 'heading', spans: termsSpans(line.replace(/^#{1,3} /, '').trim()) })
    else if (/^[-*] /.test(line)) {
      const item = termsSpans(line.slice(2).trim())
      if (last?.kind === 'bullets') last.items.push(item)
      else out.push({ kind: 'bullets', items: [item] })
    } else if (last?.kind === 'para' && last.lines.length) last.lines.push(termsSpans(line))
    else out.push({ kind: 'para', lines: [termsSpans(line)] })
  }
  return out.filter((b) => b.kind !== 'para' || b.lines.length > 0)
}
