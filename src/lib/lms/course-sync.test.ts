import { describe, it, expect } from 'vitest'
import { sameJson, carryExerciseIds, carryQuizIds, likeness, matchItems, planCourseSync, riskyRemovals, type ExistingModule } from './course-sync'
import { parseCourseFolder } from './markdown-import'
import { parseQuizMarkdown } from './lesson-quiz'

const QUIZ = `1. Why didn't Owen apply at first?
- [ ] He wasn't old enough :: No.
- [x] He decided for them that they'd say no :: Right.
Why: The first no often comes from us.

2. What did Marisol ask?
- [ ] Whether he knew Dr. Lee :: Close.
- [x] Whether the post said it, or he did :: Yes.
Why: Good questions show the story.
`

const week = (extra = '', quiz = QUIZ) => `# Week 1: Know your story
Dimension: Lead Yourself

## The story you tell yourself

Owen saw the post.

### Exercise: Your story

What did you want?
[Write here]

How did you feel?
[Choose one]
- Relieved
- Both
${extra}
### Quiz

${quiz}
## Put it to work

### Proof: one thing I did

What did you do?
[Write here]
`

function asExisting(md: string): ExistingModule[] {
  const c = parseCourseFolder([{ name: '01-week-1.md', content: md }])
  return c.modules.map((m, mi) => ({
    id: `m${mi}`,
    title: m.title,
    lessons: m.lessons.map((l, li) => ({
      id: `m${mi}l${li}`,
      title: l.title,
      learnerData: 1,
      blocks: l.blocks.map((b, bi) => ({ id: `m${mi}l${li}b${bi}`, type: b.type, title: b.title, content: b.content, learnerData: 1 })),
    })),
  }))
}

describe('likeness and matching', () => {
  it('scores shared words', () => {
    expect(likeness('Why did Owen not apply?', 'Why did Owen not apply at first?')).toBeGreaterThan(0.8)
    expect(likeness('Asking for help', 'The story you tell yourself')).toBe(0)
  })
  it('matches same title, then similar, then same place', () => {
    const m = matchItems(['Alpha one', 'Beta two', 'Gamma'], ['beta two!', 'Alpha one more', 'Totally new'], (x) => x, (x) => x, { byPlace: true })
    expect(m).toEqual([1, 0, 2])
  })
})

describe('carrying ids', () => {
  it('a reworded quiz question keeps its id; a removed one goes; a new one gets a fresh id', () => {
    const old = parseQuizMarkdown(QUIZ)
    const next = parseQuizMarkdown(`1. Brand new question about trust?
- [x] Yes :: ok
- [ ] No :: no
Why: x

2. Why didn't Owen apply for the board at first?
- [ ] He wasn't old enough :: No.
- [x] He decided for them that they would say no :: Right.
- [ ] He was busy :: No.
Why: The first no often comes from us.
`)
    const r = carryQuizIds(old, next)
    expect(r).toMatchObject({ kept: 1, added: 1, removed: 1 })
    const [fresh, kept] = r.content.questions
    expect(kept.id).toBe('q1')
    expect(kept.options.map((o) => o.id)).toEqual(['q1o1', 'q1o2', 'q1o3'])
    expect(fresh.id).toBe('q3') // never reuses q1/q2
    expect(fresh.options.map((o) => o.id)).toEqual(['q3o1', 'q3o2'])
  })
  it('exercise prompts keep their ids when reordered or reworded', () => {
    const old = { prompts: [{ id: 'p1', kind: 'text' as const, label: 'What did you want?' }, { id: 'p2', kind: 'text' as const, label: 'How did it go?' }] }
    const next = { prompts: [{ id: 'p1', kind: 'text' as const, label: 'How did it go for you?' }, { id: 'p2', kind: 'text' as const, label: 'What did you want?' }, { id: 'p3', kind: 'text' as const, label: 'Anything else' }] }
    expect(carryExerciseIds(old, next).prompts.map((p) => p.id)).toEqual(['p2', 'p1', 'p3'])
  })
})

describe('planCourseSync', () => {
  it('re-importing the same files keeps everything and changes nothing', () => {
    const existing = asExisting(week())
    const plan = planCourseSync(existing, parseCourseFolder([{ name: '01-week-1.md', content: week() }]))
    expect(plan.removals).toEqual([])
    expect(plan.counts.lessons).toEqual({ kept: 2, added: 0, removed: 0 })
    expect(plan.counts.blocks.changed).toBe(0)
    expect(plan.modules[0].lessons.every((l) => l.id && l.blocks.every((b) => b.id))).toBe(true)
  })
  it('edited text and an added lesson keep the old ids; a removed exercise with answers is flagged', () => {
    const existing = asExisting(week())
    const edited = week().replace('Owen saw the post.', 'Owen saw the post on Tuesday.').replace(/### Exercise: Your story[\s\S]*?- Both\n/, '') + '\n## A new lesson\n\nSome text.\n'
    const plan = planCourseSync(existing, parseCourseFolder([{ name: '01-week-1.md', content: edited }]))
    expect(plan.counts.lessons).toMatchObject({ kept: 2, added: 1 })
    const risky = riskyRemovals(plan)
    expect(risky).toHaveLength(1)
    expect(risky[0]).toMatchObject({ kind: 'block', id: 'm0l0b1' })
    const quiz = plan.modules[0].lessons[0].blocks.find((b) => b.type === 'LESSON_QUIZ')!
    expect(quiz.id).toBe('m0l0b2')
  })
  it('a renamed week is still the same week', () => {
    const existing = asExisting(week())
    const plan = planCourseSync(existing, parseCourseFolder([{ name: '01-week-1.md', content: week().replace('Know your story', 'Know your own story') }]))
    expect(plan.modules[0].id).toBe('m0')
    expect(plan.notes.join(' ')).toMatch(/renamed/)
  })
})

describe('sameJson', () => {
  it('ignores key order, as the database reorders keys', () => {
    expect(sameJson({ a: 1, b: { c: [1, { d: 2, e: 3 }] } }, { b: { c: [1, { e: 3, d: 2 }] }, a: 1 })).toBe(true)
    expect(sameJson({ a: 1 }, { a: 2 })).toBe(false)
  })
})
