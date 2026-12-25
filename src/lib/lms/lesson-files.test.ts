import { describe, expect, it } from 'vitest'
import { lessonFiles } from './markdown-import'

const names = (fs: { name: string }[]) => fs.map((f) => f.name)

describe('lessonFiles: which picked files are lessons', () => {
  it('a chosen course folder: the 15 lesson files, not the 3 notes in images/', () => {
    const picked = [
      'course/course.md', 'course/00-getting-started.md',
      ...Array.from({ length: 12 }, (_, i) => `course/${String(i + 1).padStart(2, '0')}-week-${i + 1}.md`),
      'course/13-after-week-12.md',
      'course/images/CREDITS-A.md', 'course/images/CREDITS-B.md', 'course/images/DRAWINGS.md',
      'course/images/w1-l1.webp', 'course/images/contact-A.jpg', 'course/images/w1-l1-a.svg',
    ].map((name) => ({ name }))
    const r = lessonFiles(picked)
    expect(r.kept).toHaveLength(15)
    expect(names(r.skipped)).toEqual(['course/images/CREDITS-A.md', 'course/images/CREDITS-B.md', 'course/images/DRAWINGS.md'])
  })
  it('CREDITS and DRAWINGS notes are skipped even at the top of the folder, any case', () => {
    const r = lessonFiles([{ name: 'c/credits.md' }, { name: 'c/Drawings-notes.md' }, { name: 'c/CREDITS-B.markdown' }, { name: 'c/01-week-1.md' }])
    expect(names(r.kept)).toEqual(['c/01-week-1.md'])
    expect(r.skipped).toHaveLength(3)
  })
  it('a lesson whose name only contains the word is kept', () => {
    expect(names(lessonFiles([{ name: 'c/05-credits-and-thanks-week.md' }, { name: 'c/week-drawings.md' }]).kept)).toEqual(['c/05-credits-and-thanks-week.md', 'c/week-drawings.md'])
  })
  it('single files picked without a folder (bare names, Windows paths) work', () => {
    const r = lessonFiles([{ name: '01-week-1.md' }, { name: 'notes.txt' }, { name: 'c\\images\\DRAWINGS.md' }, { name: 'c\\02-week-2.MD' }])
    expect(names(r.kept)).toEqual(['01-week-1.md', 'c\\02-week-2.MD'])
    expect(names(r.skipped)).toEqual(['c\\images\\DRAWINGS.md'])
  })
  it('the command-line import (bare names from the folder) keeps the same 15', () => {
    const top = ['course.md', '00-getting-started.md', '01-week-1.md', 'images'].map((name) => ({ name }))
    expect(names(lessonFiles(top).kept)).toEqual(['course.md', '00-getting-started.md', '01-week-1.md'])
  })
})
