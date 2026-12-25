import { describe, it, expect } from 'vitest'
import { splitSentences, splitLong, aboutMinutes, estimateSeconds, MAX_SENTENCE_CHARS } from './sentences'
import {
  accentOf,
  assignCastVoices,
  genderFromName,
  groupByAccent,
  isNovelty,
  parseCastLines,
  pickNarrator,
  plainVoiceName,
  readCast,
  usableVoices,
  type CastMember,
  type VoiceLike,
} from './device-voices'
import { buildSpeechUnits, unitAfterContinue, WAIT_CUE, WAIT_CUE_SHORT } from './speech-units'

const v = (name: string, lang = 'en-US', localService = true, def = false): VoiceLike => ({ voiceURI: name, name, lang, localService, default: def })

describe('splitSentences', () => {
  it('splits on full stops, questions and exclamations, keeping closing quotes', () => {
    expect(splitSentences('She said "Go." Then she left! Did he? Yes.')).toEqual(['She said "Go."', 'Then she left!', 'Did he?', 'Yes.'])
  })
  it('does not split abbreviations, initials, decimals or e.g.', () => {
    expect(splitSentences('Dr. Lee met Mr. J. Smith at 3.5 p.m. on Friday. It went well.')).toEqual([
      'Dr. Lee met Mr. J. Smith at 3.5 p.m. on Friday.',
      'It went well.',
    ])
    expect(splitSentences('Pick one, e.g. a friend. Then call them.')).toEqual(['Pick one, e.g. a friend.', 'Then call them.'])
  })
  it('handles ellipses, ?! and text with no final stop', () => {
    expect(splitSentences('Wait... what?! no way')).toEqual(['Wait...', 'what?!', 'no way'])
  })
  it('gives nothing for empty text', () => {
    expect(splitSentences('   ')).toEqual([])
  })
  it('splits very long sentences at a natural break', () => {
    const long = `${'word '.repeat(30)}and then, ${'more '.repeat(30)}end.`
    const parts = splitSentences(long)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_SENTENCE_CHARS)
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long.replace(/\s+/g, ' ').trim())
  })
  it('splitLong leaves short text alone', () => {
    expect(splitLong('Short one.')).toEqual(['Short one.'])
  })
})

describe('times', () => {
  it('estimates about 150 words a minute and says "About N min"', () => {
    expect(estimateSeconds('word '.repeat(150))).toBe(60)
    expect(aboutMinutes(6 * 60 + 10)).toBe('About 6 min')
    expect(aboutMinutes(20)).toBe('Under a minute')
  })
})

describe('voice names and accents', () => {
  it('gives plain names', () => {
    expect(plainVoiceName(v('Microsoft Aria Online (Natural) - English (United States)'))).toBe('Aria')
    expect(plainVoiceName(v('Samantha (Enhanced)'))).toBe('Samantha, enhanced')
    expect(plainVoiceName(v('Google UK English Female'))).toBe('Google, woman')
    expect(plainVoiceName(v('en-us-x-sfg-local'))).toBe('Device voice')
  })
  it('groups by accent', () => {
    expect(accentOf(v('Daniel', 'en-GB'))).toBe('British')
    expect(accentOf(v('Fiona', 'en-GB-u-sd-gbsct'))).toBe('Scottish')
    expect(accentOf(v('Microsoft Libby Online (Natural) - English (United Kingdom)', 'en'))).toBe('British')
    expect(accentOf(v('Moira', 'en_IE'))).toBe('Irish')
  })
  it('guesses gender from known names', () => {
    expect(genderFromName('Microsoft Guy Online (Natural)')).toBe('male')
    expect(genderFromName('Karen')).toBe('female')
    expect(genderFromName('Google US English')).toBe('unknown')
  })
  it('leaves out novelty voices and other languages', () => {
    const list = usableVoices([v('Bubbles'), v('Zarvox'), v('Thomas', 'fr-FR'), v('Samantha')])
    expect(list.map((x) => x.name)).toEqual(['Samantha'])
    expect(isNovelty(v('Bad News'))).toBe(true)
  })
  it('lists the listener’s own accent first', () => {
    const groups = groupByAccent([v('Daniel', 'en-GB'), v('Samantha', 'en-US'), v('Karen', 'en-AU')], 'en-GB')
    expect(groups.map((g) => g.accent)).toEqual(['British', 'American', 'Australian'])
  })
})

describe('pickNarrator', () => {
  const voices = [v('Google US English', 'en-US', false, true), v('Samantha', 'en-US'), v('Daniel', 'en-GB')]
  it('prefers an on-device voice over an online default', () => {
    expect(pickNarrator(voices, null)?.name).toBe('Samantha')
  })
  it('keeps the saved choice when the device still has it', () => {
    expect(pickNarrator(voices, 'Daniel')?.name).toBe('Daniel')
    expect(pickNarrator(voices, 'Gone')?.name).toBe('Samantha')
  })
  it('never picks an online voice on its own', () => {
    expect(pickNarrator([v('Google US English', 'en-US', false, true)], null)).toBeNull()
    // ...but a listener who chose one keeps it.
    expect(pickNarrator([v('Google US English', 'en-US', false, true)], 'Google US English')?.name).toBe('Google US English')
  })
  it('prefers the listener’s accent', () => {
    expect(pickNarrator(voices, null, 'en-GB')?.name).toBe('Daniel')
  })
})

describe('assignCastVoices', () => {
  const cast: CastMember[] = [
    { name: 'Owen', kind: 'young man' },
    { name: 'Marisol', kind: 'young woman' },
    { name: 'Ms Reyes', kind: 'woman' },
  ]
  const key = (p: { voiceURI: string | null; pitch: number; rate: number }) => `${p.voiceURI}|${p.pitch}|${p.rate}`

  it('gives each person their own voice of the right kind when the device has enough', () => {
    const narrator = v('Samantha')
    const all = [narrator, v('Daniel', 'en-GB'), v('Karen', 'en-AU'), v('Moira', 'en-IE'), v('Alex')]
    const out = assignCastVoices(all, narrator, cast)
    expect(['Daniel', 'Alex']).toContain(out.Owen.voiceURI)
    expect(['Karen', 'Moira']).toContain(out.Marisol.voiceURI)
    expect(['Karen', 'Moira']).toContain(out['Ms Reyes'].voiceURI)
    expect(out.Marisol.voiceURI).not.toBe(out['Ms Reyes'].voiceURI)
  })

  it('is the same every time (a person sounds the same in every lesson)', () => {
    const all = [v('Samantha'), v('Daniel', 'en-GB'), v('Karen', 'en-AU')]
    expect(assignCastVoices(all, all[0], cast)).toEqual(assignCastVoices(all, all[0], cast))
  })

  it('with only one voice, tells people apart with small pitch and speed changes', () => {
    const only = v('Samantha')
    const out = assignCastVoices([only], only, cast)
    const profiles = Object.values(out)
    expect(new Set(profiles.map(key)).size).toBe(3)
    for (const p of profiles) {
      expect(key(p)).not.toBe('null|1|1') // never exactly the narrator
      expect(p.pitch).toBeGreaterThanOrEqual(0.85)
      expect(p.pitch).toBeLessThanOrEqual(1.15)
      expect(p.rate).toBeGreaterThanOrEqual(0.94)
      expect(p.rate).toBeLessThanOrEqual(1.06)
    }
  })

  it('with two voices, everyone is still different from the narrator and each other', () => {
    const narrator = v('Samantha')
    const out = assignCastVoices([narrator, v('Daniel', 'en-GB')], narrator, [...cast, { name: 'Coach Dee', kind: 'man' }])
    const all = Object.values(out).map(key)
    expect(new Set(all).size).toBe(4)
    expect(all).not.toContain('null|1|1')
    expect(all).not.toContain('Samantha|1|1')
  })

  it('never gives a character an online voice', () => {
    const narrator = v('Samantha')
    const out = assignCastVoices([narrator, v('Google UK English Male', 'en-GB', false)], narrator, [{ name: 'Owen', kind: 'young man' }])
    expect(out.Owen.voiceURI).not.toBe('Google UK English Male')
  })
})

describe('cast lines', () => {
  it('reads "- Name: kind" and reports problems', () => {
    const r = parseCastLines(['- Owen: young man', '- Marisol: Young Woman', '- Bob: robot', 'nonsense', '- owen: man'])
    expect(r.cast).toEqual([
      { name: 'Owen', kind: 'young man' },
      { name: 'Marisol', kind: 'young woman' },
    ])
    expect(r.problems).toHaveLength(3)
  })
  it('readCast ignores bad stored data', () => {
    expect(readCast([{ name: 'Owen', kind: 'young man' }, { name: 'X', kind: 'dog' }, null, 'y'])).toEqual([{ name: 'Owen', kind: 'young man' }])
    expect(readCast(null)).toEqual([])
  })
})

describe('buildSpeechUnits for the device player', () => {
  const blocks = [
    {
      id: 'b1',
      type: 'TEXT',
      sortOrder: 0,
      content: { format: 'markdown', content: '> **Owen:** They only take people they know.\n\n> **Marisol:** Did it say that, or did you?\n\n> **Try this:** Ask one person.' },
    },
    { id: 'b2', type: 'EXERCISE', title: 'Your turn', sortOrder: 1, content: { intro: 'Think of a time.', prompts: [{ id: 'p1', kind: 'text', label: 'What happened?' }, { id: 'p2', kind: 'single', label: 'How did it feel?', options: ['Good', 'Bad'] }] } },
    { id: 'b3', type: 'LESSON_QUIZ', sortOrder: 2, content: { questions: [{}, {}, {}] } },
  ]

  it('marks dialogue lines with the speaker and does not read the name', () => {
    const units = buildSpeechUnits(blocks, 'Lesson', { cast: ['Owen', 'Marisol'], interactive: true })
    const owen = units.find((u) => u.key === 'b1:0')!
    expect(owen.speaker).toBe('Owen')
    expect(owen.text).toBe('They only take people they know.')
    const callout = units.find((u) => u.key === 'b1:2')!
    expect(callout.speaker).toBeUndefined()
    expect(callout.text).toBe('Try this. Ask one person.')
  })

  it('reads each exercise question and waits after it', () => {
    const units = buildSpeechUnits(blocks, 'Lesson', { interactive: true })
    const p1 = units.find((u) => u.key === 'b2:p1')!
    expect(p1.pause).toBe('exercise')
    expect(p1.text).toBe(`What happened? ${WAIT_CUE}`)
    const p2 = units.find((u) => u.key === 'b2:p2')!
    expect(p2.text).toContain('Choose one. Good. Bad.')
    expect(p2.text.endsWith(` ${WAIT_CUE_SHORT}`)).toBe(true) // the full cue only the first time
    expect(units.filter((u) => u.text.includes(WAIT_CUE)).length).toBe(1)
    expect(units.find((u) => u.key === 'b2:title')?.label).toBe('Exercise: Your turn')
  })

  it('Continue on the last stop ends the lesson instead of repeating it', () => {
    const units = buildSpeechUnits(blocks, 'Lesson', { interactive: true })
    const last = units.length - 1
    expect(units[last].pause).toBe('quiz')
    expect(unitAfterContinue(last, units.length)).toBeNull()
    expect(unitAfterContinue(last - 1, units.length)).toBe(last)
    expect(unitAfterContinue(0, 1)).toBeNull()
  })

  it('announces the quiz and waits', () => {
    const quiz = buildSpeechUnits(blocks, 'Lesson', { interactive: true }).find((u) => u.key === 'b3:quiz')!
    expect(quiz.pause).toBe('quiz')
    expect(quiz.text).toContain('3 quick questions')
  })

  it('without the interactive option, behaves as before (no exercise or quiz units, label read)', () => {
    const units = buildSpeechUnits(blocks, 'Lesson')
    expect(units.some((u) => u.key.startsWith('b2:') || u.key.startsWith('b3:'))).toBe(false)
    expect(units.find((u) => u.key === 'b1:0')!.text).toBe('Owen. They only take people they know.')
  })
})
