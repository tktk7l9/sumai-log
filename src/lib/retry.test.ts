import { describe, expect, it } from 'vitest'

import { isTransientStatus } from './retry'

describe('isTransientStatus', () => {
  it.each([408, 429, 500, 502, 503, 504, 522])('%i may pass', (status) => {
    expect(isTransientStatus(status)).toBe(true)
  })

  it.each([400, 401, 403, 404, 410, 451])('%i stays the same', (status) => {
    expect(isTransientStatus(status)).toBe(false)
  })
})
