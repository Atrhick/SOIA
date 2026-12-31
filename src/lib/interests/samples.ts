/**
 * The sample page's six made-up people (data.js), three per assessment, with the page lines the sample itself
 * shows for them (samples.json, made by running the sample's own scoring). Used by the "line for line" test and by
 * the admin preview's "Fill in a newer / partway / well on the way person". Not editable content.
 */
import data from './samples.json'
import type { InterestAnswers, InterestContent, InterestKindKey } from './content'

export interface SamplePerson {
  name: string
  label: string
  text: string
  /** Question id -> answer id, or points (1-3) for scored questions, as in data.js. */
  a: Record<string, string | number>
  lines: Record<string, unknown>
}

export const SAMPLE_PEOPLE = data as unknown as Record<InterestKindKey, SamplePerson[]>

/** A sample person's answers for this content (scored answers matched by points, so it follows answer swaps). */
export function sampleAnswers(c: InterestContent, p: SamplePerson): InterestAnswers {
  const picks: Record<string, string> = {}
  for (const q of c.questions) {
    const v = p.a[q.id]
    if (v === undefined || !q.answers) continue
    const hit = typeof v === 'number' ? q.answers.find((x) => x.points === v) : q.answers.find((x) => x.id === v)
    if (hit) picks[q.id] = hit.id
  }
  return { picks, text: p.text }
}
