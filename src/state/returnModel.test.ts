import { describe, it, expect, beforeEach } from 'vitest'
import { getReturnModel, setReturnModel, modesFor, singleModeFor } from './returnModel'

describe('returnModel preference', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to assumed', () => {
    expect(getReturnModel()).toBe('assumed')
  })

  it('round-trips each value and clears the key for the default', () => {
    for (const m of ['historical', 'both'] as const) {
      setReturnModel(m)
      expect(getReturnModel()).toBe(m)
      expect(localStorage.getItem('corollary_return_model')).toBe(m)
    }
    setReturnModel('assumed')
    expect(getReturnModel()).toBe('assumed')
    expect(localStorage.getItem('corollary_return_model')).toBeNull()
  })

  it('ignores an unrecognised stored value', () => {
    localStorage.setItem('corollary_return_model', 'garbage')
    expect(getReturnModel()).toBe('assumed')
  })

  it('maps the setting to Monte Carlo modes', () => {
    expect(modesFor('assumed')).toEqual(['normal'])
    expect(modesFor('historical')).toEqual(['historicalBlock'])
    expect(modesFor('both')).toEqual(['normal', 'historicalBlock'])
    expect(singleModeFor('both')).toBe('normal')
    expect(singleModeFor('historical')).toBe('historicalBlock')
  })
})
