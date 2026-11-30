import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'

/**
 * cal_amount — 후정산금 append-only 로그.
 *
 * 원본 파일 `docs/common/cal_amount.xlsx` 그대로의 단순 구조:
 *   A: 상품코드 / B: 후정산금
 *
 * **append-only**:
 *   - 동일 productCode 가 여러 번 추가될 수 있다 (이력 보존).
 *   - 계산식에서는 **가장 큰 id 의 행(=가장 최근에 추가된 값)** 이 winner.
 *   - 화면 정렬도 id DESC (최신이 최상단).
 *   - 즉 import 시에는 엑셀 row 1(사용자 멘탈 모델상 "최신")이 가장 큰 id 를 받도록 **역순 INSERT**.
 *
 * UNIQUE constraint 는 두지 않는다 (중복 productCode 가 정상 입력).
 * productCode 검색·룩업 최적화를 위한 일반 index 만 유지.
 *
 * **company** (2026-11, JKM/투윙스 분기): 후정산금은 사업자별로 다르다.
 *   - 값은 `src/lib/company` 의 키(`jkm` / `twowings`). winner 판정도 회사 안에서.
 *   - 기존 행은 마이그레이션에서 전부 `jkm` 으로 채운다.
 *   - DB default 없음(0012 에서 제거): company 를 빠뜨린 INSERT 는 조용히 jkm 으로 들어가지 않고
 *     NOT NULL 에러로 막힌다. (0011 의 default 'jkm' 은 배포 전환용이었다.)
 */
export const calAmount = pgTable(
  'cal_amount',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    company: text('company').notNull(),
    productCode: text('product_code').notNull(),
    extraSettlement: integer('extra_settlement').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('cal_amount_product_code_idx').on(t.productCode),
    // 회사별 맵 조회(getCalAmountMap)·목록 필터용.
    index('cal_amount_company_product_code_idx').on(t.company, t.productCode),
  ],
)

export type CalAmount = typeof calAmount.$inferSelect
export type NewCalAmount = typeof calAmount.$inferInsert
