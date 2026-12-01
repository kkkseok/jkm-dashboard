'use server'

import { db } from '@/db/client'
import {
  groupBundleItem,
  groupErpCode,
  groupMarketMap,
  groupUploadStage,
} from '@/db/schema'
import { eq, inArray, lt, sql } from 'drizzle-orm'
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
 * 매 업로드가 **전체 스냅샷**이라 실제 테이블을 통째로 바꾼다. 범위가 소스마다 다르다(2026-12):
 *   - 상품 마스터 원본 = **브랜드별** → 그 브랜드의 group_market_map + group_bundle_item 만 바꾼다.
 *   - ERP 코드표(product_info) = **공통** → group_erp_code 전체를 바꾼다.
 * 파싱은 클라이언트(브라우저)에서 끝내고, 결과 행을 청크로 보내온다 (Server Action body 제한 1MB).
 *
 * "임시 보관 → 한 번에 확정" (2026-12 점검 4번): 청크는 group_upload_stage 에만 쌓고, 마지막
 * commit 이 한 트랜잭션 안에서 실제 테이블을 비우고 임시 보관분을 옮긴다. 중간에 끊기거나 확정이
 * 실패하면(행 수 불일치·마켓코드 충돌) 실제 테이블은 이전 그대로다. 확정은 advisory lock 으로 한 번에
 * 하나씩만 돈다(두 사람이 동시에 올려도 섞이지 않고 나중 확정이 통째로 이긴다).
 *
 * 호출 순서(클라이언트, upload.ts): stageGroupChunk(uploadId, kind, seq, rows)* → commitGroup*Upload(uploadId, …)
 */

const STAGE_MAX_ROWS = 5000
const uploadIdSchema = z.string().uuid()
const marketRowSchema = z.object({
  marketCode: z.string().min(1),
  sabangnetCode: z.string(),
  selfCode: z.string().nullable(),
  productName: z.string(),
  isComposite: z.boolean(),
  quantity: z.number().int().nullable(),
})
const bundleRowSchema = z.object({
  bundleSabangnetCode: z.string().min(1),
  seq: z.number().int(),
  componentSelfCode: z.string().min(1),
  quantity: z.number().int(),
})
const erpRowSchema = z.object({
  selfCode: z.string().nullable(),
  erpCode: z.string().min(1),
  erpName: z.string(),
})
const STAGE_ROW_SCHEMA = {
  market: z.array(marketRowSchema).max(STAGE_MAX_ROWS),
  bundle: z.array(bundleRowSchema).max(STAGE_MAX_ROWS),
  erp: z.array(erpRowSchema).max(STAGE_MAX_ROWS),
} as const
export type StageKind = keyof typeof STAGE_ROW_SCHEMA

/** 청크 하나를 임시 보관. 행 모양을 검사해(공개 엔드포인트라) 잘못된 값은 확정 전에 막는다. */
export async function stageGroupChunk(
  uploadId: string,
  kind: StageKind,
  seq: number,
  rows: MarketMapInput[] | BundleItemInput[] | ErpCodeInput[],
): Promise<void> {
  const id = uploadIdSchema.parse(uploadId)
  const k = z.enum(['market', 'bundle', 'erp']).parse(kind)
  const n = z.number().int().min(0).parse(seq)
  const parsed = STAGE_ROW_SCHEMA[k].parse(rows)
  await db.insert(groupUploadStage).values({ uploadId: id, kind: k, seq: n, rows: parsed })
}

/** 확정 트랜잭션 공통: 한 번에 하나만, 하루 지난 임시 보관 찌꺼기 정리. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
async function lockAndSweep(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('group_upload_commit'))`)
  await tx.delete(groupUploadStage).where(lt(groupUploadStage.createdAt, sql`now() - interval '1 day'`))
}

/** 임시 보관 행(jsonb 배열)을 파일 순서대로 펼치는 FROM 절. */
const stagedRows = (uploadId: string, kind: StageKind) => sql`
  ${groupUploadStage} s
  cross join lateral jsonb_array_elements(s.rows) with ordinality as e(v, ord)
  where s.upload_id = ${uploadId} and s.kind = ${kind}`

function assertCount(label: string, got: number, expected: number): void {
  if (got !== expected) {
    throw new Error(
      `${label} ${expected}건 중 ${got}건만 전달되어 등록하지 않았습니다. 기존 데이터는 그대로입니다. 다시 올려 주세요.`,
    )
  }
}

/** 상품 마스터 확정 — 그 브랜드의 마켓맵·묶음을 임시 보관분으로 통째 교체. */
export async function commitGroupMarketUpload(
  brand: GroupBrand,
  uploadId: string,
  expected: { market: number; bundle: number },
): Promise<void> {
  const b = groupBrandSchema.parse(brand)
  const id = uploadIdSchema.parse(uploadId)
  await db.transaction(async (tx) => {
    await lockAndSweep(tx)
    await tx.delete(groupBundleItem).where(eq(groupBundleItem.brand, b))
    await tx.delete(groupMarketMap).where(eq(groupMarketMap.brand, b))
    const market = await tx.execute(sql`
      insert into ${groupMarketMap} (brand, market_code, sabangnet_code, self_code, product_name, is_composite, quantity)
      select ${b}, v->>'marketCode', v->>'sabangnetCode', v->>'selfCode', v->>'productName',
             (v->>'isComposite')::boolean, (v->>'quantity')::int
      from ${stagedRows(id, 'market')}
      order by s.seq, e.ord`)
    const bundle = await tx.execute(sql`
      insert into ${groupBundleItem} (brand, bundle_sabangnet_code, seq, component_self_code, quantity)
      select ${b}, v->>'bundleSabangnetCode', (v->>'seq')::int, v->>'componentSelfCode', (v->>'quantity')::int
      from ${stagedRows(id, 'bundle')}
      order by s.seq, e.ord`)
    assertCount('마켓코드', market.count, expected.market)
    assertCount('묶음 구성', bundle.count, expected.bundle)
    await tx.delete(groupUploadStage).where(eq(groupUploadStage.uploadId, id))
  })
}

/** ERP 코드표 확정 — group_erp_code 를 임시 보관분으로 통째 교체(파일 순서 = id 순서 유지). */
export async function commitGroupErpUpload(uploadId: string, expected: number): Promise<void> {
  const id = uploadIdSchema.parse(uploadId)
  await db.transaction(async (tx) => {
    await lockAndSweep(tx)
    await tx.execute(sql`truncate table ${groupErpCode} restart identity`)
    const erp = await tx.execute(sql`
      insert into ${groupErpCode} (self_code, erp_code, erp_name)
      select v->>'selfCode', v->>'erpCode', v->>'erpName'
      from ${stagedRows(id, 'erp')}
      order by s.seq, e.ord`)
    assertCount('ERP 코드', erp.count, expected)
    await tx.delete(groupUploadStage).where(eq(groupUploadStage.uploadId, id))
  })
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
