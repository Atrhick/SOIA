import { fillSafetyText, inlineSegments, parseSafetyText, quickCallButtons, TEXT_LABELS, type SafetyPage } from '@/lib/coach-path/safety-page'

type Fields = Pick<SafetyPage, 'text' | 'contactName' | 'contactPhone' | 'backupName' | 'backupPhone'>

/**
 * One line of the safety page: **bold** as text (never HTML); phone numbers tap to call, with a taller tap area that
 * doesn't move the lines (padding + equal negative margin); 988 and Childhelp also get a "Text" button after the line.
 */
function Line({ text, phones }: { text: string; phones: string[] }) {
  const segs = inlineSegments(text, phones)
  const texts = Array.from(new Set(segs.filter((s) => s.sms).map((s) => s.sms!)))
  return (
    <>
      {segs.map((s, i) => {
        const cls = s.bold ? 'font-semibold' : undefined
        return s.tel ? (
          <a key={i} href={s.tel} className={`-my-2.5 inline-block whitespace-nowrap px-0.5 py-2.5 font-semibold text-primary-700 underline underline-offset-2 ${cls ?? ''}`}>
            {s.text}
          </a>
        ) : (
          <span key={i} className={cls}>{s.text}</span>
        )
      })}
      {texts.map((sms) => (
        <a key={sms} href={sms} className="ml-2 inline-flex min-h-[2.25rem] items-center whitespace-nowrap rounded-full border border-primary-700 px-3 text-sm font-semibold text-primary-700 print:hidden">
          {TEXT_LABELS[sms] ?? 'Text'}
        </a>
      ))}
    </>
  )
}

/** Right under the title: who to call, from the four fields only. Buttons on screen, plain names and numbers in print. */
function QuickCall({ page }: { page: Fields }) {
  const buttons = quickCallButtons(page)
  return (
    <section aria-labelledby="tell-now" className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 print:mb-3 print:border-gray-400 print:bg-white print:p-2">
      <h2 id="tell-now" className="mb-3 text-lg font-semibold text-gray-900 print:mb-1 print:text-base">Need to tell someone now?</h2>
      <div className="space-y-2 print:hidden">
        {buttons.map((b) =>
          b.tel ? (
            <a key={b.label} href={b.tel} className={`flex min-h-12 w-full items-center justify-center rounded-lg px-4 py-2 text-center text-base font-semibold ${b.number === '911' ? 'bg-red-700 text-white' : 'bg-primary-700 text-white'}`}>
              {b.label}
            </a>
          ) : (
            <span key={b.label} className="flex min-h-12 w-full items-center justify-center rounded-lg border border-dashed border-gray-400 px-4 py-2 text-center text-base text-gray-600">
              {b.label} (no number yet)
            </span>
          ),
        )}
      </div>
      <ul className="hidden text-sm print:block">
        {buttons.map((b) => <li key={b.label}>{b.label.replace(/^Call /, '').replace(/^In danger\? Call 911/, 'In danger: 911')}{b.number === '911' ? '' : `: ${b.number}`}</li>)}
      </ul>
    </section>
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
            return (
              <div key={i}>
                <h1 className="mb-3 text-2xl font-bold text-gray-900 print:text-xl">{b.text}</h1>
                {i === 0 && <QuickCall page={page} />}
              </div>
            )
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
