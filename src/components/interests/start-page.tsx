/**
 * /start/young-adults[/slug] and /start/coach[/slug] (server). Closed = "This page isn't open yet." and nothing
 * else: no assessment text in the HTML, the page data or the title. Open = the LIVE version, with the person
 * interestReplier allows (unknown, inactive or switched-off links, paused or NOT_CLEAR coaches: the team version).
 */
import Image from 'next/image'
import { INTERESTS_STAGE_1 } from '@/lib/interests-switch'
import { interestOpen, interestReplier, inviterIdBySlug, liveVersion } from '@/lib/interests/server'
import { viaParam } from '@/app/(landing)/join/[slug]/load'
import type { Metadata } from 'next'
import type { InterestKindKey } from '@/lib/interests/content'
import { visitorContent } from '@/lib/interests/visit'
import { InterestFlow } from './interest-flow'

/** The help line is on every screen, closed ones included (not assessment content). */
export const HELP_LINE = 'Having a hard time? Call or text 988, day or night. It’s free.'

/**
 * The page title and link preview: the assessment's own title while it's open (so a texted link says what it is),
 * never the person's name; closed = only "NowTransformed". Never indexed.
 */
export async function interestMetadata(kind: InterestKindKey, slugParts?: string[]): Promise<Metadata> {
  const closed: Metadata = { title: 'NowTransformed', robots: { index: false, follow: false } }
  try {
    if ((slugParts?.length ?? 0) > 1 || !INTERESTS_STAGE_1 || !(await interestOpen(kind))) return closed
    const live = await liveVersion(kind)
    if (!live?.content.title) return closed
    const title = `${live.content.title} | NowTRANSFORMED`
    return { ...closed, title, openGraph: { title, siteName: 'NowTRANSFORMED', type: 'website' }, twitter: { card: 'summary', title } }
  } catch {
    return closed
  }
}

export function InterestHeader() {
  return (
    <header className="flex items-center bg-white px-4 py-3 sm:px-[5vw]">
      <Image src="/brand/nowtransformed-logo.png" alt="NowTransformed" width={800} height={201} priority className="h-[38px] w-auto sm:h-[46px]" />
    </header>
  )
}

export function InterestClosed() {
  return (
    <div className="min-h-screen bg-white text-[#101a2b]">
      <InterestHeader />
      <main className="px-4 py-16 sm:px-[5vw]">
        <h1 className="text-2xl font-bold">This page isn&apos;t open yet.</h1>
      </main>
      <footer className="px-4 py-6 text-[15px] sm:px-[5vw]"><p>{HELP_LINE}</p></footer>
    </div>
  )
}

export async function InterestStartPage({ kind, slugParts, via }: { kind: InterestKindKey; slugParts?: string[]; via?: string | string[] }) {
  // Only /start/<kind> or /start/<kind>/<slug>; anything deeper is unknown.
  if ((slugParts?.length ?? 0) > 1) return <InterestClosed />
  if (!INTERESTS_STAGE_1 || !(await interestOpen(kind))) return <InterestClosed />
  const live = await liveVersion(kind)
  if (!live) return <InterestClosed />
  const slug = slugParts?.[0] ? decodeURIComponent(slugParts[0]).slice(0, 120) : null
  const who = await interestReplier(kind, await inviterIdBySlug(slug))
  return (
    <div className="min-h-screen bg-white text-[#101a2b]">
      <InterestHeader />
      <InterestFlow
        kind={kind}
        // Only what the page uses: no message drafts, no stage 3 form words.
        content={visitorContent(live.content)}
        versionId={live.id}
        versionNumber={live.number}
        // A link that doesn't show anyone counts and moves on as the team version.
        slug={who.person ? slug : null}
        via={viaParam(via)}
        person={who.person}
        replyBy={who.replyBy}
      />
    </div>
  )
}
