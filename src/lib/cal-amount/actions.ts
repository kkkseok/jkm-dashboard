'use server'

import { db } from '@/db/client'
import { calAmount, type CalAmount } from '@/db/schema'
import { and, desc, eq, ilike, inArray, sql } from 'drizzle-orm'
import { companySchema, type Company } from '@/lib/company'
import { revalidatePath } from 'next/cache'
import {
  calAmountBatchSchema,
  calAmountInputSchema,
  listCalAmountParamsSchema,
  type CalAmountBatchItem,
  type CalAmountInput,
  type ListCalAmountParams,
} from './schema'

const PATH = '/cal-amount'

/*
 * 모든 함수는 첫 인자로 회사(company)를 받는다 (2026-11, JKM/투윙스 분기).
 * 후정산금은 사업자별로 다르므로 조회·추가·삭제·winner 판정이 전부 회사 안에서만 이뤄진다.
 * 호출 측은 "화면에 보이는 데이터의 회사"를 넘긴다 — 쿠키를 서버에서 다시 읽지 않는 이유는
 * 다른 탭에서 회사를 바꿨을 때 지금 화면과 다른 회사에 저장되는 일을 막기 위해서다.
 */

/**
 * append-only INSERT. 동일 productCode 가 이미 있어도 새 row 추가.
 * 가장 최근(=가장 큰 id) row 가 계산식 winner.
 */
export async function appendCalAmount(
  company: Company,
  input: CalAmountInput,
): Promise<CalAmount> {
  const co = companySchema.parse(company)
  const v = calAmountInputSchema.parse(input)

  const [row] = await db
    .insert(calAmount)
    .values({
      company: co,
      productCode: v.productCode,
      extraSettlement: v.extraSettlement,
    })
    .returning()

  revalidatePath(PATH)
  return row
}

/**
 * 대량 업로드용 **청크 단위** 다중행 INSERT.
 *
 * 클라이언트가 엑셀을 파싱·역순 정렬한 뒤 청크(기본 500행)로 나눠 호출한다.
 * 한 번의 다중행 INSERT 로 처리하며 삽입된 행을 **INSERT 순서(= id 오름차순)** 로 반환.
 *
 * - 검증은 관대한 `calAmountBatchSchema` (폼의 엄격 정규식 미적용).
 * - `revalidatePath` 는 호출하지 않는다. 청크마다 revalidate 하면 과도하므로
 *   업로드 완료 후 호출자가 `router.refresh()` 로 한 번에 동기화한다.
 * - "엑셀 1행 = 최신(가장 큰 id)" 은 호출자의 **역순 삽입 순서**로 보장된다
 *   (이 함수는 받은 배열 순서대로 INSERT 할 뿐).
 */
export async function appendCalAmountBatch(
  company: Company,
  items: CalAmountBatchItem[],
): Promise<CalAmount[]> {
  const co = companySchema.parse(company)
  const parsed = calAmountBatchSchema.parse(items)
  if (parsed.length === 0) return []

  const rows = await db
    .insert(calAmount)
    .values(
      parsed.map((it) => ({
        company: co,
        productCode: it.productCode,
        extraSettlement: it.extraSettlement,
      })),
    )
    .returning()

  return rows
}

/**
 * 행 단위 삭제 (id 기준). productCode 가 같은 다른 이력 행은 영향 없음.
 * 회사 조건을 함께 걸어 다른 회사 행은 지워지지 않는다 — 대상이 없으면 에러.
 */
export async function deleteCalAmount(company: Company, id: number): Promise<void> {
  const co = companySchema.parse(company)
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('id 가 필요합니다')
  }
  const deleted = await db
    .delete(calAmount)
    .where(and(eq(calAmount.company, co), eq(calAmount.id, id)))
    .returning({ id: calAmount.id })
  if (deleted.length === 0) {
    throw new Error('삭제할 행을 찾지 못했습니다 (이미 삭제됐거나 다른 회사의 행입니다)')
  }
  revalidatePath(PATH)
}

/**
 * 여러 행 일괄 삭제 (id 배열). 체크박스 선택 일괄 삭제용.
 * 중복/비정상 id 는 무시하고, **실제로 삭제된** 건수를 반환 (다른 회사 행은 제외됨).
 */
export async function deleteCalAmountMany(
  company: Company,
  ids: number[],
): Promise<number> {
  const co = companySchema.parse(company)
  const valid = Array.from(new Set(ids)).filter(
    (id) => Number.isInteger(id) && id > 0,
  )
  if (valid.length === 0) return 0
  const deleted = await db
    .delete(calAmount)
    .where(and(eq(calAmount.company, co), inArray(calAmount.id, valid)))
    .returning({ id: calAmount.id })
  revalidatePath(PATH)
  return deleted.length
}

export type ListCalAmountResult = {
  rows: CalAmount[]
  total: number
}

/**
 * 페이지네이션 + 검색 목록. productCode 대소문자 무시 부분일치.
 * 정렬: id DESC (최신 = 가장 큰 id 가 최상단).
 * 기본 pageSize = 100.
 */
export async function listCalAmount(
  company: Company,
  params: ListCalAmountParams = {},
): Promise<ListCalAmountResult> {
  const co = companySchema.parse(company)
  const { search, page, pageSize } = listCalAmountParamsSchema.parse(params)

  const where = and(
    eq(calAmount.company, co),
    search && search.trim().length > 0
      ? ilike(calAmount.productCode, `%${search}%`)
      : undefined,
  )

  const offset = (page - 1) * pageSize

  const [rows, totalRow] = await Promise.all([
    db
      .select()
      .from(calAmount)
      .where(where)
      .orderBy(desc(calAmount.id))
      .limit(pageSize)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(calAmount)
      .where(where),
  ])

  return {
    rows,
    total: totalRow[0]?.count ?? 0,
  }
}

/**
 * 분석 페이지 룩업용.
 * append-only 구조에서 같은 productCode 가 여러 행이면 **가장 큰 id** 의 값이 winner.
 * Postgres DISTINCT ON 으로 productCode 별 최신 1건만 가져옴.
 * **회사 안에서만** winner 를 고른다 — 다른 회사 후정산금은 섞이지 않는다.
 *
 * TODO(scale): 행 수가 수십만 이상으로 늘면 server-side join 또는 캐싱 검토.
 */
export async function getCalAmountMap(
  company: Company,
): Promise<Map<string, number>> {
  const co = companySchema.parse(company)
  const rows = await db.execute<{
    product_code: string
    extra_settlement: number
  }>(sql`
    SELECT DISTINCT ON (product_code)
      product_code, extra_settlement
    FROM cal_amount
    WHERE company = ${co}
    ORDER BY product_code, id DESC
  `)

  const map = new Map<string, number>()
  for (const r of rows) {
    map.set(r.product_code, r.extra_settlement)
  }
  return map
}
