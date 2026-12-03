'use server'

import { db } from '@/db/client'
import { soldoutRun, soldoutTarget } from '@/db/schema'
import { desc, isNotNull, notInArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { isSupportedUrl } from './read'
import {
  MAX_TARGETS,
  TARGET_STATUSES,
  soldoutTargetInputSchema,
  type SoldoutDashboard,
  type SoldoutTargetInput,
  type SoldoutUploadDiff,
  type TargetStatus,
} from './types'

/**
 * 품절 관리(/soldout) Server Action.
 *
 * 목록 업로드는 **URL 기준 교체**: 같은 URL 은 확인 결과를 유지하고(상품명·채널·순서만 갱신),
 * 새 URL 은 추가, 목록에서 빠진 URL 은 삭제한다. 약 870건이라 한 번의 호출·한 트랜잭션으로 끝낸다.
 */

const inputSchema = z
  .array(soldoutTargetInputSchema)
  .min(1, '등록할 주소가 없습니다.')
  .max(MAX_TARGETS, `한 번에 최대 ${MAX_TARGETS}건까지 올릴 수 있습니다.`)
  .refine((rows) => new Set(rows.map((r) => r.url)).size === rows.length, '같은 주소가 두 번 들어 있습니다.')

type Reader = Pick<typeof db, 'select'>

async function diff(rows: SoldoutTargetInput[], reader: Reader): Promise<SoldoutUploadDiff> {
  const existing = new Set((await reader.select({ url: soldoutTarget.url }).from(soldoutTarget)).map((e) => e.url))
  const kept = rows.filter((r) => existing.has(r.url)).length
  return { added: rows.length - kept, kept, removed: existing.size - kept }
}

/** 업로드 미리보기 — DB 와 비교해 추가/유지/삭제 건수. */
export async function previewSoldoutUpload(input: SoldoutTargetInput[]): Promise<SoldoutUploadDiff> {
  return diff(inputSchema.parse(input), db)
}

/** 업로드 반영. 한 트랜잭션이라 중간에 실패하면 기존 목록이 그대로 남는다. */
export async function replaceSoldoutTargets(input: SoldoutTargetInput[]): Promise<SoldoutUploadDiff> {
  const rows = inputSchema.parse(input)
  return db.transaction(async (tx) => {
    const result = await diff(rows, tx)
    await tx.delete(soldoutTarget).where(notInArray(soldoutTarget.url, rows.map((r) => r.url)))
    await tx
      .insert(soldoutTarget)
      .values(rows)
      .onConflictDoUpdate({
        target: soldoutTarget.url,
        set: {
          matCode: sql`excluded.mat_code`,
          productName: sql`excluded.product_name`,
          channel: sql`excluded.channel`,
          sortOrder: sql`excluded.sort_order`,
        },
      })
    return result
  })
}

const isStatus = (s: string | null): s is TargetStatus => (TARGET_STATUSES as readonly (string | null)[]).includes(s)

export async function getSoldoutDashboard(): Promise<SoldoutDashboard> {
  const targets = await db.select().from(soldoutTarget).orderBy(soldoutTarget.sortOrder)
  const [last] = await db
    .select({
      finishedAt: soldoutRun.finishedAt,
      error: soldoutRun.error,
      // 경과 시간은 DB now() 기준(서버 시각에 기대지 않는다).
      hours: sql<number>`extract(epoch from now() - ${soldoutRun.finishedAt})::float8 / 3600`,
    })
    .from(soldoutRun)
    .where(isNotNull(soldoutRun.finishedAt))
    .orderBy(desc(soldoutRun.id))
    .limit(1)
  return {
    rows: targets.map((t) => ({
      id: t.id,
      matCode: t.matCode,
      productName: t.productName,
      channel: t.channel,
      url: t.url,
      status: isStatus(t.status) ? t.status : null,
      statusSince: t.statusSince?.toISOString() ?? null,
      supported: isSupportedUrl(t.url),
    })),
    lastCheckedAt: last?.finishedAt?.toISOString() ?? null,
    hoursSinceCheck: last ? Number(last.hours) : null,
    lastError: last?.error ?? null,
    lastRegisteredAt:
      targets.reduce<Date | null>((m, t) => (!m || t.createdAt > m ? t.createdAt : m), null)?.toISOString() ?? null,
  }
}
