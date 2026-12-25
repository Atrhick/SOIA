import { describe, it, expect } from 'vitest'
import { parseSayLines, readSayAs, toSpoken } from './spoken-text'

const say = (s: string, list = [] as { word: string; say: string }[]) => toSpoken(s, list).text

describe('toSpoken', () => {
  it('says the brand as two words, any spelling', () => {
    expect(say('Welcome to NowTRANSFORMED.')).toBe('Welcome to Now Transformed.')
    expect(say('the NowTransformed team')).toBe('the Now Transformed team')
    expect(say('Now Transformed')).toBe('Now Transformed')
  })
  it('reads ranges, slashes and short forms as words', () => {
    expect(say('For ages 16-24 and 16 – 24.')).toBe('For ages 16 to 24 and 16 to 24.')
    expect(say('Answer yes/no.')).toBe('Answer yes or no.')
    expect(say('Open 24/7, e.g. on Sundays.')).toBe('Open day and night, for example, on Sundays.')
    expect(say('Talent vs effort.')).toBe('Talent versus effort.')
    expect(say('Pens, paper, etc.')).toBe('Pens, paper, and so on.')
  })
  it('leaves dates, phone numbers and fractions alone', () => {
    expect(say('On 2026-12-25 call 555-123-4567.')).toBe('On 2026-12-25 call 555-123-4567.')
    expect(say('About 1/2 of them.')).toBe('About 1/2 of them.')
  })
  it('turns a long dash into a pause and drops arrows and marks', () => {
    expect(say('He paused — then spoke.')).toBe('He paused, then spoke.')
    expect(say('Before – after.')).toBe('Before, after.')
    expect(say('Cue → action → reward')).toBe('Cue action reward')
    expect(say('Write here: ______ ok **bold**')).toBe('Write here: ok bold')
  })
  it('uses "Say it like this", whole words only, longest first', () => {
    const list = [
      { word: 'Wanjiru', say: 'wan jeeroo' },
      { word: 'Coach Rhea', say: 'Coach Ray-ah' },
    ]
    expect(say('Wanjiru and Coach Rhea met.', list)).toBe('wan jeeroo and Coach Ray-ah met.')
    expect(say('Wanjirus', list)).toBe('Wanjirus')
  })
  it('maps spoken positions back to the page word, whatever the length change', () => {
    const page = 'Wanjiru joined NowTRANSFORMED at 16-24 today.'
    const s = toSpoken(page, [{ word: 'Wanjiru', say: 'wan jeeroo' }])
    expect(s.text).toBe('wan jeeroo joined Now Transformed at 16 to 24 today.')
    const at = (w: string) => s.toPage(s.text.indexOf(w))
    expect(at('jeeroo')).toBe(page.indexOf('Wanjiru'))
    expect(at('joined')).toBe(page.indexOf('joined'))
    expect(at('Transformed')).toBe(page.indexOf('NowTRANSFORMED'))
    expect(at('today')).toBe(page.indexOf('today'))
  })
})

describe('Say it like this list', () => {
  it('parses lines and reports bad ones', () => {
    const r = parseSayLines(['- Wanjiru: wan jeeroo', '- Tendai: ten dye', 'Kezia kez-ee-ah', '- wanjiru: again'])
    expect(r.sayAs).toEqual([
      { word: 'Wanjiru', say: 'wan jeeroo' },
      { word: 'Tendai', say: 'ten dye' },
    ])
    expect(r.problems).toHaveLength(2)
  })
  it('reads stored values safely', () => {
    expect(readSayAs([{ word: 'a', say: 'b' }, { word: 1 }, null])).toEqual([{ word: 'a', say: 'b' }])
    expect(readSayAs('nope')).toEqual([])
  })
})
