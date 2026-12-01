import { describe, expect, it } from 'vitest'
import { companyLabel, isCompany, isCompanyScopedPath, parseCompany } from '@/lib/company'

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

describe('isCompanyScopedPath', () => {
  it('회사별 페이지와 그 하위 경로', () => {
    expect(isCompanyScopedPath('/minus')).toBe(true)
    expect(isCompanyScopedPath('/cal-amount')).toBe(true)
    expect(isCompanyScopedPath('/minus/detail')).toBe(true)
    // 그룹은 회사 → 브랜드 2단 (2026-12)
    expect(isCompanyScopedPath('/group-upload')).toBe(true)
    expect(isCompanyScopedPath('/group-sources')).toBe(true)
  })

  it('공용 페이지와 이름만 비슷한 경로는 제외', () => {
    expect(isCompanyScopedPath('/image-match')).toBe(false)
    expect(isCompanyScopedPath('/products')).toBe(false)
    expect(isCompanyScopedPath('/group')).toBe(false)
    expect(isCompanyScopedPath('/minus-old')).toBe(false)
    expect(isCompanyScopedPath('/')).toBe(false)
  })
})
