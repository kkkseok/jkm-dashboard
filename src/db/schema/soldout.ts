import { bigserial, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

/**
 * 품절 관리(soldout) 모듈 테이블 (2026-12). 기획: Drive `261203_품절관리-기획_v1.1.md`.
 *
 * 채널 상품 페이지를 매일 1회 확인해 판매가 안 되는 상품만 화면에 보여 준다.
 * JKM 전용이라 회사 컬럼이 없다(투윙스용이 필요해지면 그때 추가). 이력 테이블도 두지 않는다.
 *
 *   soldout_target  확인 대상 URL 한 줄 + 최신 결과
 *   soldout_run     배치 실행 1회 기록 (화면의 마지막 확인 시각)
 */

/**
 * soldout_target — 확인 대상.
 *
 * **키는 URL**(자재코드는 목록에 중복이 있어 키로 쓰지 않는다). 목록을 다시 올리면 URL 기준으로 맞춘다:
 * 같은 URL 은 결과를 유지하고, 새 URL 은 추가, 빠진 URL 은 삭제 → 다시 올려도 품절 확인일이 초기화되지 않는다.
 * status: null(아직 확인 안 함) | 'on_sale' | 'soldout' | 'failed'(페이지를 못 읽음) — src/lib/soldout/types.ts
 */
export const soldoutTarget = pgTable(
  'soldout_target',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    matCode: text('mat_code').notNull(),
    productName: text('product_name').notNull(),
    channel: text('channel').notNull(),
    url: text('url').notNull(),
    /** 엑셀에 나온 순서 — 화면 기본 정렬. */
    sortOrder: integer('sort_order').notNull(),
    status: text('status'),
    /** 지금 상태가 시작된 시각. 품절이면 품절 확인일. */
    statusSince: timestamp('status_since', { withTimezone: true }),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    /** 판독 근거(짧게) 또는 확인 실패 사유. */
    evidence: text('evidence'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('soldout_target_url_uniq').on(t.url)],
)

/** soldout_run — 배치 실행 1회. */
export const soldoutRun = pgTable('soldout_run', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  total: integer('total').notNull().default(0),
  soldout: integer('soldout').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  error: text('error'),
})

export type SoldoutTarget = typeof soldoutTarget.$inferSelect
export type SoldoutRun = typeof soldoutRun.$inferSelect
