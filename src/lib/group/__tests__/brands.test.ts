import { describe, expect, it } from 'vitest'
import { groupBrandErpLookup, groupBrandsOf, isGroupBrand } from '../brands'

/** 회사 ↔ 브랜드 1:N (2026-12 사용자 확정). CJ제일제당·밸루어 = JKM, 투윙스 브랜드는 미정. */
describe('group brands', () => {
  it('회사별 브랜드 목록', () => {
    expect(groupBrandsOf('jkm').map((b) => b.key)).toEqual(['cj', 'velour'])
    expect(groupBrandsOf('twowings')).toEqual([])
  })

  it('ERP 코드표 조회 키 — CJ 자체코드 / 밸루어 ERP 코드', () => {
    expect(groupBrandErpLookup('cj')).toBe('selfCode')
    expect(groupBrandErpLookup('velour')).toBe('erpCode')
  })

  it('브랜드 키 검사', () => {
    expect(isGroupBrand('velour')).toBe(true)
    expect(isGroupBrand('벨루어')).toBe(false)
  })
})
