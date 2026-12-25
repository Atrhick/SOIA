import type { ReactNode } from 'react'
import { Bookmark, Target, Users, type LucideIcon } from 'lucide-react'
import { parseInline, parseMarkdown, type Inline, type MdBlock } from '@/lib/lms/markdown'
import { paragraphKey, stripInlineMarkdown } from '@/lib/lessons/lesson-paragraphs'
import { headingSlug } from '@/lib/lms/lesson-quiz'

/** Callouts the course text uses ("> **Try this:** ..."), each with its own icon. Other labels keep the plain style. */
const CALLOUTS: Record<string, { icon: LucideIcon; box: string; iconClass: string }> = {
  'try this': { icon: Target, box: 'border-primary-300 bg-primary-50/60', iconClass: 'text-primary-700' },
  'real life': { icon: Users, box: 'border-emerald-300 bg-emerald-50/60', iconClass: 'text-emerald-700' },
  remember: { icon: Bookmark, box: 'border-amber-300 bg-amber-50/70', iconClass: 'text-amber-700' },
}

/**
 * Renders a markdown TEXT block. Each paragraph carries `data-audio-key` (paragraphKey(blockId, N),
 * N = index in parseMarkdown's output, the same numbering the audio maker uses), so the lesson
 * audio player can highlight the paragraph being spoken and "tap to listen from here".
 * Any other renderer gets follow-along by adding the same attribute and the AUDIO_PARAGRAPH classes.
 */

/** Highlight set by the player (data-audio-active) and a pointer while audio is playing on the page. */
export const AUDIO_PARAGRAPH =
  'scroll-mt-28 scroll-mb-28 rounded-md transition-colors duration-300 motion-reduce:transition-none ' +
  'data-[audio-active=true]:bg-amber-50 data-[audio-active=true]:shadow-[inset_3px_0_0_0_theme(colors.amber.400)] ' +
  '[[data-lesson-audio-live]_&]:cursor-pointer'

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.v
      case 'br':
        return <br key={i} />
      case 'code':
        return (
          <code key={i} className="rounded bg-gray-100 px-1 text-[0.9em]">
            {n.v}
          </code>
        )
      case 'strong':
        return <strong key={i}>{renderInline(n.c)}</strong>
      case 'em':
        return <em key={i}>{renderInline(n.c)}</em>
      case 'link':
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" className="text-primary-700 underline">
            {renderInline(n.c)}
          </a>
        )
    }
  })
}
const inline = (s: string) => renderInline(parseInline(s))

function Block({ b, audioKey }: { b: MdBlock; audioKey: string }) {
  const attrs = { 'data-audio-key': audioKey }
  switch (b.type) {
    case 'heading': {
      const size = b.level <= 1 ? 'text-2xl mt-6' : b.level === 2 ? 'text-xl mt-6' : 'text-lg mt-5'
      const Tag = `h${Math.min(6, Math.max(2, b.level + 1))}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
      // The id lets a quiz's "Look back" link jump here.
      return (
        <Tag {...attrs} id={headingSlug(stripInlineMarkdown(b.text))} className={`${AUDIO_PARAGRAPH} !scroll-mt-40 ${size} mb-2 font-bold text-gray-900 focus:outline-none`}>
          {inline(b.text)}
        </Tag>
      )
    }
    case 'list': {
      const List = b.ordered ? 'ol' : 'ul'
      return (
        <List {...attrs} className={`${AUDIO_PARAGRAPH} mb-4 space-y-1 pl-6 ${b.ordered ? 'list-decimal' : 'list-disc'}`}>
          {b.items.map((l, i) => (
            <li key={i}>{inline(l)}</li>
          ))}
        </List>
      )
    }
    case 'quote': {
      const callout = b.label ? CALLOUTS[b.label.trim().toLowerCase()] : undefined
      if (callout) {
        const Icon = callout.icon
        return (
          <aside {...attrs} className={`${AUDIO_PARAGRAPH} mb-4 rounded-r-md border-l-4 px-4 py-3 text-gray-800 ${callout.box}`}>
            <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-gray-900">
              <Icon className={`h-4 w-4 shrink-0 ${callout.iconClass}`} aria-hidden="true" />
              {b.label}
            </p>
            <p>{inline(b.text)}</p>
          </aside>
        )
      }
      return (
        <blockquote {...attrs} className={`${AUDIO_PARAGRAPH} mb-4 border-l-4 border-primary-200 bg-gray-50 px-4 py-2 text-gray-800`}>
          {b.label && <p className="mb-1 text-sm font-semibold text-gray-900">{b.label}</p>}
          <p>{inline(b.text)}</p>
        </blockquote>
      )
    }
    case 'table':
      return (
        <div {...attrs} className={`${AUDIO_PARAGRAPH} relative mb-4 overflow-x-auto`}>
          <table className="min-w-full text-sm">
            <thead>
              <tr>
                {b.header.map((c, j) => (
                  <th key={j} className="px-2 py-1 text-left align-top font-semibold">
                    {inline(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i} className="border-t">
                  {r.map((c, j) => (
                    <td key={j} className="px-2 py-1 align-top">
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'image': {
      // Never cropped: each picture keeps its own shape. Photos (1600 x 900) reserve a 16:9 space while
      // loading; drawings ("w3-l1-a.webp") have their own heights. On phones the picture runs to the
      // card's edges so a drawing's words stay readable. Alt text and captions are not read aloud.
      const drawing = /-[a-z]\.(webp|png|jpe?g|svg)$/i.test(b.src)
      return (
        <figure className="group -mx-4 my-5 first:-mt-4 sm:mx-0 sm:first:mt-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={b.src}
            alt={b.alt}
            loading="lazy"
            decoding="async"
            {...(drawing ? {} : { width: 1600, height: 900 })}
            className="block h-auto w-full bg-gray-50 group-first:rounded-t-[7px] sm:rounded-md"
          />
          {(b.caption || drawing) && (
            <figcaption className="mt-1.5 px-4 text-sm leading-snug text-gray-600 sm:px-0">
              {b.caption && inline(b.caption)}
              {drawing && (
                <a href={b.src} target="_blank" rel="noopener noreferrer" className="mt-1 flex min-h-11 items-center font-medium text-primary-800 underline">
                  Open the drawing full size
                </a>
              )}
            </figcaption>
          )}
        </figure>
      )
    }
    case 'hr':
      return <hr className="my-6" />
    case 'code':
      return (
        <pre className="mb-4 overflow-x-auto rounded bg-gray-50 p-3 text-sm">
          <code>{b.text}</code>
        </pre>
      )
    default:
      return (
        <p {...attrs} className={`${AUDIO_PARAGRAPH} mb-4 leading-relaxed text-gray-800`}>
          {inline(b.text)}
        </p>
      )
  }
}

/** A run of dialogue lines: quotes labelled with names from the course's cast list. */
function Dialogue({ lines }: { lines: { b: Extract<MdBlock, { type: 'quote' }>; speaker: string; key: string }[] }) {
  // Sides alternate by speaker, in the order people first speak in this exchange.
  const order: string[] = []
  for (const l of lines) if (!order.includes(l.speaker)) order.push(l.speaker)
  return (
    <div className="mb-4 space-y-2" role="group" aria-label={`Conversation between ${order.join(' and ')}`}>
      {lines.map(({ b, speaker, key }) => {
        const right = order.indexOf(speaker) % 2 === 1
        return (
          <div key={key} className={`flex ${right ? 'justify-end' : 'justify-start'}`}>
            <div
              data-audio-key={key}
              className={`${AUDIO_PARAGRAPH} max-w-[85%] rounded-2xl px-4 py-2 text-gray-800 sm:max-w-[75%] ${
                right ? 'rounded-br-md bg-primary-50 data-[audio-active=true]:bg-amber-50' : 'rounded-bl-md bg-gray-100 data-[audio-active=true]:bg-amber-50'
              }`}
            >
              <p className="text-sm font-semibold text-gray-900" data-audio-skip="">
                {speaker}
                <span className="sr-only">:</span>
              </p>
              <p>{inline(b.text)}</p>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function LessonText({ blockId, markdown, cast = [] }: { blockId: string; markdown: string; cast?: string[] }) {
  const names = new Map(cast.map((n) => [n.trim().toLowerCase(), n.trim()]))
  const blocks = parseMarkdown(markdown)
  const out: ReactNode[] = []
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    const speaker = b.type === 'quote' && b.label ? names.get(b.label.trim().toLowerCase()) : undefined
    if (b.type === 'quote' && speaker) {
      const lines: { b: Extract<MdBlock, { type: 'quote' }>; speaker: string; key: string }[] = [{ b, speaker, key: paragraphKey(blockId, i) }]
      while (i + 1 < blocks.length) {
        const n = blocks[i + 1]
        const who = n.type === 'quote' && n.label ? names.get(n.label.trim().toLowerCase()) : undefined
        if (n.type !== 'quote' || !who) break
        i++
        lines.push({ b: n, speaker: who, key: paragraphKey(blockId, i) })
      }
      out.push(<Dialogue key={`d${i}`} lines={lines} />)
      continue
    }
    out.push(<Block key={i} b={b} audioKey={paragraphKey(blockId, i)} />)
  }
  return <div className="max-w-none text-base">{out}</div>
}
