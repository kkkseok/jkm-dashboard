'use server'

import { db } from '@/db/client'
import {
  groupBundleItem,
  groupErpCode,
  groupMarketMap,
} from '@/db/schema'
import { asc, and, inArray } from 'drizzle-orm'
import { type Company, companySchema } from '@/lib/company'
import {
  groupBrandErpLookup,
  groupBrandLabel,
  groupBrandsOf,
  isGroupBrand,
} from '../brands'
import { buildGroupName, type GroupNameItem } from './name'
import type {
  NoMappingLine,
  OutputRow,
  ResolveResult,
  UnmappedLine,
} from './types'

type ErpRow = { selfCode: string | null; erpCode: string; erpName: string }

/**
 * no_mapping 주문 목록 → group_upload 출력 행 + 미매핑 목록 해석.
 *
 * 매핑 체인: 마켓코드 → group_market_map → (단품) group_erp_code / (복합) group_bundle_item → group_erp_code.
 * 미매핑(A 정책): 시장맵 없음 / erp 없음 / 묶음 없음·내품 erp 없음 → 출력 제외 + 경고.
 * 그룹일련번호는 매핑 성공 행만 입력 순서대로 1..N 재부여(미매핑 제외 후에도 연번).
 *
 * 브랜드(2026-12): no_mapping 한 파일에 브랜드가 섞여 온다. 마켓코드(전 브랜드 유일)로 브랜드가 정해지고,
 *   - 조회 범위는 **선택 회사의 브랜드**로 한정한다(헤더 회사 토글). 다른 회사 브랜드 마켓코드는 미매핑.
 *   - 묶음 내품은 그 마켓코드 행의 브랜드 안에서만 찾는다.
 *   - 공통 ERP 코드표를 찾는 키가 브랜드마다 다르다(CJ=자체코드, 밸루어=ERP 코드 — brands.ts erpLookup).
 *     자체코드는 유일하지 않아(같은 자체코드에 (G)/[B2B] 변형) 파일 순서상 첫 행(id 최소)을 쓴다.
 *   - M(자체코드) = ERP 코드표의 자체코드 그대로 — 밸루어처럼 미기입이면 빈칸.
 *
 * DB 조회는 마켓코드/자체코드 단위 벌크 IN 으로 N+1 회피.
 */
export async function resolveGroupUpload(
  company: Company,
  lines: NoMappingLine[],
): Promise<ResolveResult> {
  const brands = groupBrandsOf(companySchema.parse(company)).map((b) => b.key)
  const inputCount = lines.length

  // 1) 마켓코드 dedup (첫 등장만, 순서 보존)
  const seen = new Set<string>()
  const deduped: NoMappingLine[] = []
  for (const l of lines) {
    if (seen.has(l.marketCode)) continue
    seen.add(l.marketCode)
    deduped.push(l)
  }
  const dupCount = inputCount - deduped.length

  if (deduped.length === 0 || brands.length === 0) {
    return {
      rows: [],
      unmapped: deduped.map((l) => ({
        marketCode: l.marketCode,
        marketProductName: l.marketProductName,
        reason: '선택한 회사에 등록된 브랜드가 없음',
      })),
      stats: {
        inputCount,
        dupCount,
        groupCount: 0,
        rowCount: 0,
        unmappedCount: deduped.length,
      },
    }
  }

  // 2) 마켓코드 벌크 조회 (선택 회사의 브랜드 안). sabangnetCode = 마켓코드가 가리키는 SKU 유일 키.
  const marketRows = await db
    .select({
      brand: groupMarketMap.brand,
      marketCode: groupMarketMap.marketCode,
      sabangnetCode: groupMarketMap.sabangnetCode,
      selfCode: groupMarketMap.selfCode,
      isComposite: groupMarketMap.isComposite,
      quantity: groupMarketMap.quantity,
    })
    .from(groupMarketMap)
    .where(
      and(
        inArray(groupMarketMap.marketCode, deduped.map((l) => l.marketCode)),
        inArray(groupMarketMap.brand, brands),
      ),
    )
  const marketByCode = new Map(marketRows.map((m) => [m.marketCode, m]))

  // 3) 복합 SKU 의 내품 벌크 조회 → (브랜드, 사방넷코드)별 순번 정렬.
  //    ★자체코드가 아니라 사방넷코드로 역참조해야 수량 변형(x3/x6/x12)이 보존된다.
  const bundleKey = (brand: string, sabangnetCode: string) => `${brand}\u0000${sabangnetCode}`
  const compositeSabangnetCodes = [
    ...new Set(marketRows.filter((m) => m.isComposite).map((m) => m.sabangnetCode)),
  ]
  const bundleByKey = new Map<string, { seq: number; componentSelfCode: string; quantity: number }[]>()
  if (compositeSabangnetCodes.length > 0) {
    const items = await db
      .select({
        brand: groupBundleItem.brand,
        bundleSabangnetCode: groupBundleItem.bundleSabangnetCode,
        seq: groupBundleItem.seq,
        componentSelfCode: groupBundleItem.componentSelfCode,
        quantity: groupBundleItem.quantity,
      })
      .from(groupBundleItem)
      .where(
        and(
          inArray(groupBundleItem.bundleSabangnetCode, compositeSabangnetCodes),
          inArray(groupBundleItem.brand, brands),
        ),
      )
    for (const it of items) {
      const k = bundleKey(it.brand, it.bundleSabangnetCode)
      const arr = bundleByKey.get(k) ?? []
      arr.push({ seq: it.seq, componentSelfCode: it.componentSelfCode, quantity: it.quantity })
      bundleByKey.set(k, arr)
    }
    for (const arr of bundleByKey.values()) arr.sort((a, b) => a.seq - b.seq)
  }

  // 4) 필요한 모든 키(단품 + 내품)를 ERP 코드표 조회 방식별로 모아 벌크 조회.
  const needed = { selfCode: new Set<string>(), erpCode: new Set<string>() }
  const lookupOf = (brand: string) => (isGroupBrand(brand) ? groupBrandErpLookup(brand) : 'selfCode')
  for (const m of marketRows) {
    const set = needed[lookupOf(m.brand)]
    if (m.isComposite) {
      for (const c of bundleByKey.get(bundleKey(m.brand, m.sabangnetCode)) ?? []) set.add(c.componentSelfCode)
    } else if (m.selfCode) {
      set.add(m.selfCode)
    }
  }
  const erpBySelf = new Map<string, ErpRow>()
  const erpByErp = new Map<string, ErpRow>()
  const erpCols = {
    selfCode: groupErpCode.selfCode,
    erpCode: groupErpCode.erpCode,
    erpName: groupErpCode.erpName,
  }
  if (needed.selfCode.size > 0) {
    const erps = await db
      .select(erpCols)
      .from(groupErpCode)
      .where(inArray(groupErpCode.selfCode, [...needed.selfCode]))
      .orderBy(asc(groupErpCode.id))
    // 같은 자체코드가 여러 ERP 코드에 붙으면 파일 순서상 첫 행(id 최소)을 쓴다.
    for (const e of erps) if (e.selfCode && !erpBySelf.has(e.selfCode)) erpBySelf.set(e.selfCode, e)
  }
  if (needed.erpCode.size > 0) {
    const erps = await db
      .select(erpCols)
      .from(groupErpCode)
      .where(inArray(groupErpCode.erpCode, [...needed.erpCode]))
    for (const e of erps) erpByErp.set(e.erpCode, e)
  }
  const findErp = (brand: string, key: string) =>
    (lookupOf(brand) === 'erpCode' ? erpByErp : erpBySelf).get(key)
  const keyLabel = (brand: string) => (lookupOf(brand) === 'erpCode' ? 'ERP 코드' : '자체코드')
  const brandTag = (brand: string) => (isGroupBrand(brand) ? `[${groupBrandLabel(brand)}] ` : '')

  // 5) 입력 순서대로 그룹 빌드
  const rows: OutputRow[] = []
  const unmapped: UnmappedLine[] = []
  let groupNo = 0

  for (const line of deduped) {
    const m = marketByCode.get(line.marketCode)
    if (!m || !m.selfCode) {
      unmapped.push({ marketCode: line.marketCode, marketProductName: line.marketProductName, reason: '상품 마스터에 마켓코드 없음' })
      continue
    }
    const tag = brandTag(m.brand)

    // 내품 목록 구성 (단품=1개 / 묶음=내품들)
    type Comp = { quantity: number; erp: ErpRow }
    const comps: Comp[] = []
    let failReason = ''

    if (!m.isComposite) {
      const e = findErp(m.brand, m.selfCode)
      if (!e) failReason = `${tag}단품 ERP 코드 없음 (${keyLabel(m.brand)} ${m.selfCode})`
      else comps.push({ quantity: m.quantity ?? 1, erp: e })
    } else {
      const items = bundleByKey.get(bundleKey(m.brand, m.sabangnetCode)) ?? []
      if (items.length === 0) failReason = `${tag}묶음 구성 정보 없음 (사방넷코드 ${m.sabangnetCode}, 자체코드 ${m.selfCode})`
      for (const c of items) {
        const e = findErp(m.brand, c.componentSelfCode)
        if (!e) { failReason = `${tag}묶음 내품 ERP 코드 없음 (${keyLabel(m.brand)} ${c.componentSelfCode})`; break }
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

  return {
    rows,
    unmapped,
    stats: {
      inputCount,
      dupCount,
      groupCount: groupNo,
      rowCount: rows.length,
      unmappedCount: unmapped.length,
    },
  }
}
