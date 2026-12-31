import { beforeEach, describe, expect, it } from 'vitest'
import { setReturnModel } from './returnModel'
import { getCompareModel, resetCompareModels, setAllCompareModels, setCompareModel } from './compareReturnModels'

describe('compare return models', () => {
  beforeEach(() => {
    localStorage.clear()
    resetCompareModels()
  })

  it('defaults every plan to assumed', () => {
    expect(getCompareModel(1)).toBe('assumed')
  })

  it('follows the global historical setting', () => {
    setReturnModel('historical')
    expect(getCompareModel(1)).toBe('historical')
  })

  it('ignores "both" and defaults to assumed', () => {
    setReturnModel('both')
    expect(getCompareModel(1)).toBe('assumed')
  })

  it('keeps a per-plan override', () => {
    setCompareModel(2, 'historical')
    expect(getCompareModel(2)).toBe('historical')
    expect(getCompareModel(1)).toBe('assumed')
  })

  it('drops overrides when the global setting changes', () => {
    setCompareModel(2, 'historical')
    setReturnModel('historical')
    expect(getCompareModel(2)).toBe('historical')
    setCompareModel(2, 'assumed')
    expect(getCompareModel(2)).toBe('assumed')
    setReturnModel('assumed')
    expect(getCompareModel(2)).toBe('assumed')
    setReturnModel('historical')
    expect(getCompareModel(2)).toBe('historical')
  })

  it('sets every plan at once', () => {
    setCompareModel(1, 'historical')
    setAllCompareModels([1, 2, 3], 'assumed')
    expect([1, 2, 3].map(getCompareModel)).toEqual(['assumed', 'assumed', 'assumed'])
  })
})
