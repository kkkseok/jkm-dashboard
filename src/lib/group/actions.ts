'use server'

import { db } from '@/db/client'
import {
  groupBundleItem,
  groupErpCode,
  groupMarketMap,
} from '@/db/schema'
import { eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  GROUP_BRANDS,
  type ErpLookup,
  type GroupBrand,
  groupBrandSchema,
} from './brands'
import type {
  BundleItemInput,
  ErpCodeInput,
  ErpCoverage,
  MarketMapInput,
} from './types'

/**
 * 그룹 매핑 소스 적재 Server Action.
 *
 * 매 업로드가 **전체 스냅샷**이라 "비우고 새로" 적재한다. 범위가 소스마다 다르다(2026-12):
 *   - 상품 마스터 원본 = **브랜드별** → 그 브랜드의 group_market_map + group_bundle_item 만 지운다.
 *   - ERP 코드표(product_info) = **공통** → group_erp_code 전체 교체.
 * 파싱은 클라이언트(브라우저)에서 끝내고, 결과 POJO 만 청크로 보내온다 (minus/products 와 동일).
 * Next.js Server Action body 제한(기본 1MB) 때문에 대량(마켓맵 ~10만 행)은 반드시 청크 호출.
 *
 * 호출 순서(클라이언트, upload.ts):
 *   상품 마스터:  resetGroupMarketData(brand) → insertGroupMarketChunk(brand)* → insertGroupBundleChunk(brand)*
 *   ERP 코드표:   resetGroupErp()             → insertGroupErpChunk()*
 */

/** 그 브랜드의 group_market_map + group_bundle_item 비우기 (상품 마스터 재적재 시작). */
export async function resetGroupMarketData(brand: GroupBrand): Promise<void> {
  const b = groupBrandSchema.parse(brand)
  await db.transaction(async (tx) => {
    await tx.delete(groupBundleItem).where(eq(groupBundleItem.brand, b))
    await tx.delete(groupMarketMap).where(eq(groupMarketMap.brand, b))
  })
}

export async function insertGroupMarketChunk(
  brand: GroupBrand,
  rows: MarketMapInput[],
): Promise<{ inserted: number }> {
  const b = groupBrandSchema.parse(brand)
  if (rows.length === 0) return { inserted: 0 }
  // 마켓코드는 전 브랜드 유일 — 다른 브랜드와 겹치면 UNIQUE 에러로 멈춘다(조용히 덮어쓰지 않음).
  await db.insert(groupMarketMap).values(rows.map((r) => ({ ...r, brand: b })))
  return { inserted: rows.length }
}

export async function insertGroupBundleChunk(
  brand: GroupBrand,
  rows: BundleItemInput[],
): Promise<{ inserted: number }> {
  const b = groupBrandSchema.parse(brand)
  if (rows.length === 0) return { inserted: 0 }
  await db.insert(groupBundleItem).values(rows.map((r) => ({ ...r, brand: b })))
  return { inserted: rows.length }
}

/** group_erp_code 비우기 (공통 ERP 코드표 재적재 시작). */
export async function resetGroupErp(): Promise<void> {
  await db.execute(sql`truncate table ${groupErpCode} restart identity`)
}

export async function insertGroupErpChunk(
  rows: ErpCodeInput[],
): Promise<{ inserted: number }> {
  if (rows.length === 0) return { inserted: 0 }
  await db.insert(groupErpCode).values(rows)
  return { inserted: rows.length }
}

const coverageInput = z.object({
  lookup: z.enum(['selfCode', 'erpCode']),
  codes: z.array(z.string()).max(50_000),
})

/**
 * 상품 마스터가 쓰는 코드가 공통 ERP 코드표에 있는지 — 업로드 미리보기용(적재 전 확인).
 * 없는 코드는 그룹 생성 시 "ERP 코드 없음" 미매핑이 된다. ERP 코드표를 먼저 갱신해야 하는지 판단하는 근거.
 */
export async function checkErpCoverage(
  lookup: ErpLookup,
  codes: string[],
): Promise<ErpCoverage> {
  const input = coverageInput.parse({ lookup, codes })
  const unique = [...new Set(input.codes)]
  if (unique.length === 0) return { checked: 0, missing: 0, missingSample: [] }
  const col = input.lookup === 'selfCode' ? groupErpCode.selfCode : groupErpCode.erpCode
  const found = new Set<string>()
  // IN 파라미터 상한(65535) 아래로 나눠 조회.
  for (let i = 0; i < unique.length; i += 5000) {
    const part = unique.slice(i, i + 5000)
    const rows = await db.select({ code: col }).from(groupErpCode).where(inArray(col, part))
    for (const r of rows) if (r.code) found.add(r.code)
  }
  const missing = unique.filter((c) => !found.has(c))
  return { checked: unique.length, missing: missing.length, missingSample: missing.slice(0, 5) }
}

const conflictInput = z.object({
  brand: groupBrandSchema,
  codes: z.array(z.string()).max(10_000),
})

/**
 * 마켓코드가 **다른 브랜드**에 이미 적재돼 있는지 — 업로드 미리보기용.
 * 마켓코드는 전 브랜드 유일이라, 겹치면 적재가 UNIQUE 에러로 중간에 멈추고 그 브랜드는 빈 채로 남는다.
 * 그래서 적재 전에 막는다. 클라이언트가 청크(≤10,000)로 나눠 호출한다(body 1MB 제한).
 */
export async function findMarketConflicts(
  brand: GroupBrand,
  codes: string[],
): Promise<{ marketCode: string; brand: string }[]> {
  const input = conflictInput.parse({ brand, codes })
  if (input.codes.length === 0) return []
  const rows = await db
    .select({ marketCode: groupMarketMap.marketCode, brand: groupMarketMap.brand })
    .from(groupMarketMap)
    .where(inArray(groupMarketMap.marketCode, input.codes))
  return rows.filter((r) => r.brand !== input.brand)
}

/** 현재 적재 현황(화면 표시용) — 상품 마스터는 브랜드별, ERP 코드표는 공통. */
export type GroupSourceStatus = {
  brands: Record<
    GroupBrand,
    { marketCount: number; bundleCount: number; updatedAt: string | null }
  >
  erp: { count: number; selfCodeCount: number; updatedAt: string | null }
}

export async function getGroupSourceStatus(): Promise<GroupSourceStatus> {
  const market = await db
    .select({
      brand: groupMarketMap.brand,
      count: sql<number>`count(*)::int`,
      updatedAt: sql<string | null>`max(${groupMarketMap.updatedAt})`,
    })
    .from(groupMarketMap)
    .groupBy(groupMarketMap.brand)
  // 묶음 수 = 묶음 SKU(사방넷코드) 수. 내품 행 수가 아니다.
  const bundle = await db
    .select({
      brand: groupBundleItem.brand,
      count: sql<number>`count(distinct ${groupBundleItem.bundleSabangnetCode})::int`,
    })
    .from(groupBundleItem)
    .groupBy(groupBundleItem.brand)
  const [erp] = await db
    .select({
      count: sql<number>`count(*)::int`,
      selfCodeCount: sql<number>`count(${groupErpCode.selfCode})::int`,
      updatedAt: sql<string | null>`max(${groupErpCode.updatedAt})`,
    })
    .from(groupErpCode)

  const brands = Object.fromEntries(
    GROUP_BRANDS.map((b) => {
      const m = market.find((r) => r.brand === b.key)
      const bu = bundle.find((r) => r.brand === b.key)
      return [
        b.key,
        { marketCount: m?.count ?? 0, bundleCount: bu?.count ?? 0, updatedAt: m?.updatedAt ?? null },
      ]
    }),
  ) as GroupSourceStatus['brands']

  return {
    brands,
    erp: {
      count: erp?.count ?? 0,
      selfCodeCount: erp?.selfCodeCount ?? 0,
      updatedAt: erp?.updatedAt ?? null,
    },
  }
}
