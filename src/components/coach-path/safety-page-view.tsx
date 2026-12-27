import { fillSafetyText, parseSafetyText, phoneSegments, type SafetyPage } from '@/lib/coach-path/safety-page'

type Fields = Pick<SafetyPage, 'text' | 'contactName' | 'contactPhone' | 'backupName' | 'backupPhone'>

/** One line of the safety page: phone numbers are tap-to-call; 988 and Childhelp also get a "Text" link after the line. */
function Line({ text, phones }: { text: string; phones: string[] }) {
  const segs = phoneSegments(text, phones)
  const texts = Array.from(new Set(segs.filter((s) => s.sms).map((s) => `${s.sms}|${s.text}`)))
  return (
    <>
      {segs.map((s, i) =>
        s.tel ? (
          <a key={i} href={s.tel} className="whitespace-nowrap font-semibold text-primary-700 underline underline-offset-2">
            {s.text}
          </a>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
      {texts.map((t) => {
        const [sms, label] = t.split('|')
        return (
          <a key={t} href={sms} className="ml-2 inline-block whitespace-nowrap rounded-full border border-primary-700 px-2.5 py-0.5 text-sm font-semibold text-primary-700 print:hidden">
            Text {label}
          </a>
        )
      })}
    </>
  )
}

/** The safety page itself (published page, admin preview and editor preview share it). */
export function SafetyPageView({ page }: { page: Fields }) {
  const phones = [page.contactPhone, page.backupPhone]
  const blocks = parseSafetyText(fillSafetyText(page))
  return (
    <article className="safety-page mx-auto max-w-2xl break-words text-base leading-relaxed text-gray-900 [overflow-wrap:anywhere]">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'title':
            return <h1 key={i} className="mb-3 text-2xl font-bold text-gray-900 print:text-xl">{b.text}</h1>
          case 'heading':
            return <h2 key={i} className="mb-2 mt-6 text-lg font-semibold text-gray-900 print:mt-3 print:text-base">{b.text}</h2>
          case 'para':
            return <p key={i} className="mb-2 print:mb-1"><Line text={b.text} phones={phones} /></p>
          case 'bullets':
            return (
              <ul key={i} className="mb-3 list-disc space-y-1.5 pl-5 print:mb-1 print:space-y-0.5">
                {b.items.map((t, j) => <li key={j}><Line text={t} phones={phones} /></li>)}
              </ul>
            )
          case 'numbered':
            return (
              <ol key={i} className="mb-3 list-decimal space-y-1.5 pl-5 print:mb-1 print:space-y-0.5">
                {b.items.map((t, j) => <li key={j}><Line text={t} phones={phones} /></li>)}
              </ol>
            )
        }
      })}
    </article>
  )
}
