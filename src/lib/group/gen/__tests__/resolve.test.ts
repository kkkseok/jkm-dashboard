import { describe, expect, it } from 'vitest'
import { assembleGroupUpload, bundleKey, type ErpRow, type MarketRow, type ResolveData } from '../resolve'

const line = (marketCode: string, marketName = 'B-이랜드몰(jkmincorp)') => ({
  marketCode,
  marketName,
  marketProductName: `주문 ${marketCode}`,
})
const erp = (erpCode: string, erpName: string, selfCode: string | null): ErpRow => ({ erpCode, erpName, selfCode })

function data(): ResolveData {
  const market: MarketRow[] = [
    // CJ 단품: 자체코드로 ERP 코드표를 찾는다
    { brand: 'cj', marketCode: 'M1', sabangnetCode: 'S1', selfCode: '100', isComposite: false, quantity: 2 },
    // CJ 묶음: 사방넷코드로 내품을 찾는다
    { brand: 'cj', marketCode: 'M2', sabangnetCode: 'S2', selfCode: '★100_200', isComposite: true, quantity: 1 },
    // 밸루어 단품: ERP 코드로 찾는다(자체코드 칸에 ERP 코드가 들어 있음)
    { brand: 'velour', marketCode: 'V1', sabangnetCode: 'VS1', selfCode: '9809', isComposite: false, quantity: null },
    // CJ 묶음인데 내품 하나의 ERP 코드가 없음
    { brand: 'cj', marketCode: 'M3', sabangnetCode: 'S3', selfCode: '★100_999', isComposite: true, quantity: 1 },
    // 자체코드 빈 마켓코드
    { brand: 'cj', marketCode: 'M4', sabangnetCode: 'S4', selfCode: null, isComposite: false, quantity: 1 },
  ]
  return {
    marketByCode: new Map(market.map((m) => [m.marketCode, m])),
    bundleByKey: new Map([
      [bundleKey('cj', 'S2'), [{ seq: 1, componentSelfCode: '100', quantity: 3 }, { seq: 2, componentSelfCode: '200', quantity: 1 }]],
      [bundleKey('cj', 'S3'), [{ seq: 1, componentSelfCode: '100', quantity: 1 }, { seq: 2, componentSelfCode: '999', quantity: 1 }]],
    ]),
    erpBySelf: new Map([
      ['100', erp('E100', '(Y)-[CJ제일제당]-[백설]-육수', '100')],
      ['200', erp('E200', '(Y)-[CJ제일제당]-[백설]-소금', '200')],
      // 밸루어 ERP 코드와 같은 값이 자체코드로 있어도 밸루어는 자체코드로 찾지 않는다
      ['9809', erp('WRONG', '자체코드로 잘못 찾은 행', '9809')],
    ]),
    erpByErp: new Map([['9809', erp('9809', '(M)-[밸루어]-히말라야-샴푸', null)]]),
  }
}

describe('assembleGroupUpload (그룹 매핑 규칙)', () => {
  it('CJ 단품·CJ 묶음·밸루어 단품을 입력 순서대로 그룹으로 만든다', () => {
    const r = assembleGroupUpload([line('M1'), line('M2'), line('V1')], data())
    expect(r.unmapped).toEqual([])
    expect(r.groupCount).toBe(3)
    expect(r.rows.map((x) => [x.groupNo, x.seq, x.erpCode, x.quantity, x.selfCode])).toEqual([
      [1, 1, 'E100', 2, '100'],
      [2, 1, 'E100', 3, '100'],
      [2, 2, 'E200', 1, '200'],
      [3, 1, '9809', 1, ''], // 밸루어: ERP 코드로 찾고, 수량 비면 1, M열은 빈칸
    ])
    // 묶음 두 번째 내품은 브랜드 접두를 뗀 이름으로 이어진다
    expect(r.rows[1].groupName).toBe('(Y)-[CJ제일제당]-[백설]-육수x3+소금x1-[이랜드몰]-[M2]-[그룹]')
    expect(r.rows[2].groupName).toBe(r.rows[1].groupName)
  })

  it('미매핑 주문은 빠지고 그룹일련번호는 성공한 주문만 이어서 매긴다', () => {
    const r = assembleGroupUpload([line('X0'), line('M3'), line('M4'), line('M1')], data())
    expect(r.rows.map((x) => x.groupNo)).toEqual([1])
    expect(r.unmapped.map((u) => [u.marketCode, u.reason])).toEqual([
      ['X0', '상품 마스터에 마켓코드 없음'],
      ['M3', '[CJ제일제당] 묶음 내품 ERP 코드 없음 (자체코드 999)'],
      ['M4', '상품 마스터에 마켓코드 없음'],
    ])
  })

  it('밸루어 ERP 코드가 ERP 코드표에 없으면 [밸루어] 사유로 미매핑', () => {
    const d = data()
    d.erpByErp.clear()
    const r = assembleGroupUpload([line('V1')], d)
    expect(r.rows).toEqual([])
    expect(r.unmapped[0].reason).toBe('[밸루어] 단품 ERP 코드 없음 (ERP 코드 9809)')
  })

  it('묶음인데 내품 구성이 없으면 미매핑', () => {
    const d = data()
    d.bundleByKey.delete(bundleKey('cj', 'S2'))
    const r = assembleGroupUpload([line('M2')], d)
    expect(r.unmapped[0].reason).toBe('[CJ제일제당] 묶음 구성 정보 없음 (사방넷코드 S2, 자체코드 ★100_200)')
  })
})
