import { describe, it, expect } from 'vitest'
import { filterArticles, plainText, resultCountText, type KBSearchArticle } from './search'

const art = (id: string, title: string, body: string, extra: Partial<KBSearchArticle> = {}): KBSearchArticle => ({
  id,
  title,
  slug: id,
  excerpt: null,
  body,
  tags: [],
  categoryName: null,
  viewCount: 0,
  ...extra,
})

const list = [
  art('a', 'Setting weekly goals', 'How to plan your week.'),
  art('b', 'Running a group meeting', 'Start with a check-in, then the goal for the week.'),
  art('c', 'Payments', 'How sponsorships are paid.', { tags: ['money'] }),
]

describe('filterArticles', () => {
  it('returns everything for an empty query', () => {
    expect(filterArticles(list, '   ')).toHaveLength(3)
  })
  it('matches the title or the body, any case', () => {
    expect(filterArticles(list, 'GOAL').map((a) => a.id)).toEqual(['a', 'b'])
    expect(filterArticles(list, 'check-in').map((a) => a.id)).toEqual(['b'])
  })
  it('needs every word and also matches tags', () => {
    expect(filterArticles(list, 'week meeting').map((a) => a.id)).toEqual(['b'])
    expect(filterArticles(list, 'money').map((a) => a.id)).toEqual(['c'])
    expect(filterArticles(list, 'nothing-here')).toEqual([])
  })
})

describe('plainText / resultCountText', () => {
  it('strips markdown and tags', () => {
    expect(plainText('## Hi **there** [link](http://x) <b>bold</b>')).toBe('Hi there link bold')
  })
  it('words the count', () => {
    expect(resultCountText(0)).toBe('No articles found')
    expect(resultCountText(1)).toBe('1 article found')
    expect(resultCountText(4)).toBe('4 articles found')
  })
})
