import { describe, expect, it } from 'vitest'
import { ADULTS_ONLY_SCENARIOS, visibleScenarios } from './scripts'

describe('scripts for under-18s', () => {
  it('"Someone I haven\'t met" and "A public post" are adults only', () => {
    expect([...ADULTS_ONLY_SCENARIOS].sort()).toEqual(['NEW', 'POST'])
  })
  it('an under-18 never sees them', () => {
    const keys = visibleScenarios({ owns: true, minor: true }).map((s) => s.key)
    expect(keys).not.toContain('NEW')
    expect(keys).not.toContain('POST')
    expect(keys).toContain('KNOW')
  })
  it('adults still do', () => {
    const keys = visibleScenarios({ owns: true, minor: false }).map((s) => s.key)
    expect(keys).toEqual(expect.arrayContaining(['NEW', 'POST']))
  })
})
