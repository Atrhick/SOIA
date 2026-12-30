import { Fragment } from 'react'
import { parseTermsText, type TermsSpan } from '@/lib/get-involved/terms-format'

function Spans({ spans }: { spans: TermsSpan[] }) {
  return <>{spans.map((s, i) => (s.bold ? <strong key={i} className="font-semibold text-gray-900">{s.text}</strong> : <Fragment key={i}>{s.text}</Fragment>))}</>
}

/** Terms text with headings, bullets and bold (format in terms-format.ts). Fits 360px: long words wrap. */
export function TermsText({ body }: { body: string }) {
  const blocks = parseTermsText(body)
  return (
    <div className="space-y-2 break-words">
      {blocks.map((b, i) =>
        b.kind === 'heading' ? (
          <h3 key={i} className="pt-1 font-bold text-gray-900"><Spans spans={b.spans} /></h3>
        ) : b.kind === 'bullets' ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {b.items.map((it, j) => <li key={j}><Spans spans={it} /></li>)}
          </ul>
        ) : (
          <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}<Spans spans={l} /></Fragment>)}</p>
        ),
      )}
    </div>
  )
}
