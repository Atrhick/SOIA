/**
 * Event plans, Phase 3: the words "Save as template" never scrubs on their own (SPEC.md P3-9).
 *
 * Names in a plan are often not just names: "Parent of Harper", "Bank of Kigali", "Grace Will", "May Ellis".
 * Scrubbing every single part of those turned "Draft the run of show" into "Draft the run [name] show".
 * So a single name part is only scrubbed when it is 3+ letters and NOT one of these words. Full names are
 * always scrubbed, whatever words they hold.
 *
 * - STOP_WORDS: articles, prepositions, conjunctions, pronouns, titles, relationship, role and organization words.
 * - COMMON_WORDS: a few hundred of the most frequent English words.
 * - The words of the built-in templates (task titles, milestones, team names), so their own titles never change.
 *
 * Words that are also first names (QA N6, 2026-12-10): "mark", "bill", "hope" and "rose" are kept as ordinary words
 * ("Mark the room plan", "Pay the venue bill", "We hope to...", "Numbers rose"), so an ADULT called Mark or Hope
 * stays as a lone first name. "Pat", "Faith" and "Joy" are NOT on the list: they are far more often a name than a
 * word in a plan's text, so they are scrubbed. An UNDER-18's first name is always scrubbed, word or not
 * (makeScrubber in saved-templates.ts), because template text becomes task text that under-18 members read.
 */

import { PLAN_TEMPLATES } from './templates'

const STOP_WORDS = `
a an the
about above across after against along among around at before behind below beneath beside besides between beyond by
down during except for from in inside into near of off on onto out outside over past per since through throughout till
to toward towards under until up upon via with within without
and but or nor so yet both either neither than then though although because while whereas if unless whether
i me my mine myself you your yours yourself yourselves he him his himself she her hers herself it its itself
we us our ours ourselves they them their theirs themselves who whom whose which what that this these those
someone somebody anyone anybody everyone everybody nobody none each every all any some other another
mr mrs ms miss mx dr prof rev sir madam dame lord lady jr sr
parent parents mom mum mother mama dad father papa guardian guardians aunt auntie uncle grandma grandpa grandmother
grandfather granny nana grandparent son daughter brother sister sibling cousin child children kid kids family
husband wife partner friend neighbor neighbour stepmom stepdad stepmother stepfather foster carer caregiver
coach coaches team teams lead leader staff volunteer volunteers member members ambassador ambassadors guest guests
speaker speakers host sponsor sponsors vendor vendors supplier admin manager director chair president officer pastor
bank venue hotel school church club company inc ltd llc co corp group center centre foundation university college
academy institute association community city county council ministry office hall park union credit trust fund
services service catering events studio press media agency partners network society
`

const COMMON_WORDS = `
be is are was were been being am have has had having do does did doing done will would shall should can could may
might must ought not no yes
say says said get gets got make makes made go goes went gone know knew known take takes took taken see saw seen come
came think thought look looked want wanted give gave given use used find found tell told ask asked work worked seem
feel felt try tried leave left call called need needed keep kept let begin began help helped show showed hear heard play
played run ran move moved like liked live lived believe bring brought happen write wrote sit sat stand stood lose lost
pay paid meet met include continue set learn change lead understand watch follow stop create speak read allow add
spend grow open walk win offer remember mark marked bill billed hope hoped rose love consider appear buy wait serve die send expect build stay fall cut reach
kill remain suggest raise pass sell require report decide pull
time year people way day man woman thing world life hand part place case week company system program question
government number night point home water room mother area money story fact month lot right study book eye job word
business issue side kind head house friend father power hour game line end member law car city name president team
minute idea body information back face others level office door health person art war history party result morning
reason research girl guy moment air teacher force education
good new first last long great little own old big high different small large next early important few public
bad same able best better sure free true whole real full special easy clear recent certain personal open red
blue late hard major main short low wide private
also just only very even back there here now well still too again never always often sometimes ever really already
soon away together today tomorrow yesterday once twice almost much more most less many such how why when where
one two three four five six seven eight nine ten hundred thousand
`

function toSet(...lists: string[]): Set<string> {
  const out = new Set<string>()
  for (const list of lists) for (const w of list.split(/\s+/)) if (w) out.add(w.toLowerCase())
  return out
}

const WORD_SPLIT_RE = new RegExp('[^\\p{L}\\p{N}]+', 'u')

/** Every word in the built-in templates' team names, task titles and milestone names. */
function templateWords(): string {
  const texts: string[] = []
  for (const tpl of Object.values(PLAN_TEMPLATES)) {
    for (const team of tpl.teams) {
      texts.push(team.name, team.owns, team.doesntOwn)
      for (const task of team.tasks) texts.push(task.title)
    }
    for (const m of tpl.milestones) texts.push(m.name)
  }
  return texts.join(' ').split(WORD_SPLIT_RE).join(' ')
}

let plain: Set<string> | null = null
let stop: Set<string> | null = null

/** True for articles, prepositions, pronouns, titles, relationship and organization words (never a name on its own). */
export function isStopWord(word: string): boolean {
  if (!stop) stop = toSet(STOP_WORDS)
  return stop.has(word.toLowerCase())
}

let builtIn: string[] | null = null

/** The exact texts of the built-in templates (team names, owns, doesn't own, task titles, milestone names). */
export function builtInTexts(): string[] {
  if (!builtIn) {
    const out = new Set<string>()
    for (const tpl of Object.values(PLAN_TEMPLATES)) {
      for (const team of tpl.teams) {
        for (const t of [team.name, team.owns, team.doesntOwn, ...team.tasks.map((x) => x.title)]) if (t && t.trim()) out.add(t.trim())
      }
      for (const m of tpl.milestones) if (m.name.trim()) out.add(m.name.trim())
    }
    builtIn = Array.from(out)
  }
  return builtIn
}

/** True when a single word is an ordinary word, so it is not scrubbed on its own (case-insensitive). */
export function isPlainWord(word: string): boolean {
  if (!plain) plain = toSet(STOP_WORDS, COMMON_WORDS, templateWords())
  return plain.has(word.toLowerCase())
}
