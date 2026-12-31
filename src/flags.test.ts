import { describe, it, expect } from 'vitest'
import { FLAGS } from './flags'

describe('FLAGS', () => {
  it('is a plain object of booleans', () => {
    for (const v of Object.values(FLAGS)) expect(typeof v).toBe('boolean')
  })
})
