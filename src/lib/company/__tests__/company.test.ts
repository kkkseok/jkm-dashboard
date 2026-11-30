import { describe, expect, it } from 'vitest'
import { companyLabel, isCompany, parseCompany } from '@/lib/company'

describe('parseCompany', () => {
  it('알려진 키는 그대로', () => {
    expect(parseCompany('jkm')).toBe('jkm')
    expect(parseCompany('twowings')).toBe('twowings')
  })

  it('없거나 모르는 값은 JKM', () => {
    expect(parseCompany(undefined)).toBe('jkm')
    expect(parseCompany(null)).toBe('jkm')
    expect(parseCompany('')).toBe('jkm')
    expect(parseCompany('TWOWINGS')).toBe('jkm')
  })
})

describe('isCompany / companyLabel', () => {
  it('키 검증과 표시명', () => {
    expect(isCompany('twowings')).toBe(true)
    expect(isCompany('other')).toBe(false)
    expect(companyLabel('jkm')).toBe('JKM')
    expect(companyLabel('twowings')).toBe('투윙스')
  })
})
