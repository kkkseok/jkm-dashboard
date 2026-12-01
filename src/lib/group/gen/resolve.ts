/**
 * 그룹 업로드 매핑 규칙 — DB 없이 도는 순수 함수(2026-12 점검 5번, 테스트하려고 actions.ts 에서 분리).
 *
 * actions.ts resolveGroupUpload 가 DB 에서 마켓맵·묶음 내품·ERP 코드표를 벌크 조회해 넘기면,
 * 여기서 입력 순서대로 그룹을 만든다. 규칙:
 *   - 마켓코드가 없거나 자체코드가 비면 미매핑("상품 마스터에 마켓코드 없음").
 *   - 단품 = 마켓맵 자체코드 1개 / 묶음 = (브랜드, 사방넷코드)의 내품들(순번 순).
 *   - ERP 코드표를 찾는 키는 브랜드마다 다르다(CJ=자체코드, 밸루어=ERP 코드 — brands.ts erpLookup).
 *   - 내품 하나라도 ERP 코드가 없으면 그 주문 전체 미매핑(A 정책: 출력 제외 + 경고).
 *   - 그룹일련번호는 매핑 성공 주문만 1..N. M(자체코드) = ERP 코드표 자체코드(미기입이면 빈칸).
 */

import { groupBrandErpLookup, groupBrandLabel, isGroupBrand } from '../brands'
import { buildGroupName, type GroupNameItem } from './name'
import type { NoMappingLine, OutputRow, UnmappedLine } from './types'

export type ErpRow = { selfCode: string | null; erpCode: string; erpName: string }
export type MarketRow = {
  brand: string
  marketCode: string
  sabangnetCode: string
  selfCode: string | null
  isComposite: boolean
  quantity: number | null
}
export type BundleComp = { seq: number; componentSelfCode: string; quantity: number }

export type ResolveData = {
  marketByCode: Map<string, MarketRow>
  /** bundleKey(brand, 사방넷코드) → 내품(순번 정렬됨). */
  bundleByKey: Map<string, BundleComp[]>
  /** 자체코드 → ERP 행(같은 자체코드가 여럿이면 파일 순서상 첫 행). */
  erpBySelf: Map<string, ErpRow>
  erpByErp: Map<string, ErpRow>
}

export const bundleKey = (brand: string, sabangnetCode: string) => `${brand}\u0000${sabangnetCode}`
export const erpLookupOf = (brand: string) => (isGroupBrand(brand) ? groupBrandErpLookup(brand) : 'selfCode')

export function assembleGroupUpload(
  lines: NoMappingLine[],
  data: ResolveData,
): { rows: OutputRow[]; unmapped: UnmappedLine[]; groupCount: number } {
  const findErp = (brand: string, key: string) =>
    (erpLookupOf(brand) === 'erpCode' ? data.erpByErp : data.erpBySelf).get(key)
  const keyLabel = (brand: string) => (erpLookupOf(brand) === 'erpCode' ? 'ERP 코드' : '자체코드')
  const brandTag = (brand: string) => (isGroupBrand(brand) ? `[${groupBrandLabel(brand)}] ` : '')

  const rows: OutputRow[] = []
  const unmapped: UnmappedLine[] = []
  let groupNo = 0

  for (const line of lines) {
    const m = data.marketByCode.get(line.marketCode)
    if (!m || !m.selfCode) {
      unmapped.push({ marketCode: line.marketCode, marketProductName: line.marketProductName, reason: '상품 마스터에 마켓코드 없음' })
      continue
    }
    const tag = brandTag(m.brand)

    // 내품 목록 구성 (단품=1개 / 묶음=내품들)
    const comps: { quantity: number; erp: ErpRow }[] = []
    let failReason = ''

    if (!m.isComposite) {
      const e = findErp(m.brand, m.selfCode)
      if (!e) failReason = `${tag}단품 ERP 코드 없음 (${keyLabel(m.brand)} ${m.selfCode})`
      else comps.push({ quantity: m.quantity ?? 1, erp: e })
    } else {
      const items = data.bundleByKey.get(bundleKey(m.brand, m.sabangnetCode)) ?? []
      if (items.length === 0) failReason = `${tag}묶음 구성 정보 없음 (사방넷코드 ${m.sabangnetCode}, 자체코드 ${m.selfCode})`
      for (const c of items) {
        const e = findErp(m.brand, c.componentSelfCode)
        if (!e) {
          failReason = `${tag}묶음 내품 ERP 코드 없음 (${keyLabel(m.brand)} ${c.componentSelfCode})`
          break
        }
        comps.push({ quantity: c.quantity, erp: e })
      }
    }

    if (failReason || comps.length === 0) {
      unmapped.push({ marketCode: line.marketCode, marketProductName: line.marketProductName, reason: failReason || '구성 항목 없음' })
      continue
    }

    groupNo++
    const groupName = buildGroupName({
      marketName: line.marketName,
      marketCode: line.marketCode,
      items: comps.map<GroupNameItem>((c) => ({ erpName: c.erp.erpName, quantity: c.quantity })),
      brand: isGroupBrand(m.brand) ? m.brand : undefined,
    })
    comps.forEach((c, i) => {
      rows.push({
        groupNo,
        groupName,
        seq: i + 1,
        erpCode: c.erp.erpCode,
        erpName: c.erp.erpName,
        quantity: c.quantity,
        // M 자체코드 = ERP 코드표의 자체코드. CJ 는 마스터 자재코드와 같고, 밸루어는 미기입이라 빈칸.
        selfCode: c.erp.selfCode ?? '',
      })
    })
  }

  return { rows, unmapped, groupCount: groupNo }
}
