import { z } from 'zod'
import type { SaleStatus } from './read'

/** 확인 결과. 'failed' = 페이지를 못 읽음(품절과 섞지 않는다). DB 의 null = 아직 확인 안 함. */
export type TargetStatus = SaleStatus | 'failed'
export const TARGET_STATUSES: readonly TargetStatus[] = ['on_sale', 'soldout', 'failed']

/** 한 번에 받을 최대 URL 수 — 실수 업로드 방지(실제 목록은 약 870건). */
export const MAX_TARGETS = 5000

/** 목록 엑셀의 URL 한 줄. 서버에서도 이 스키마로 다시 검증한다. */
export const soldoutTargetInputSchema = z.object({
  matCode: z.string().max(100),
  productName: z.string().max(500),
  channel: z.string().min(1).max(100),
  url: z.string().regex(/^https?:\/\/\S+$/).max(2000),
  sortOrder: z.number().int().nonnegative(),
})
export type SoldoutTargetInput = z.infer<typeof soldoutTargetInputSchema>

export type SoldoutParseResult = {
  rows: SoldoutTargetInput[]
  stats: {
    /** 확인 대상 채널(판독 가능한 채널)의 URL 수. */
    supportedCount: number
    /** 채널 열에 있지만 주소가 아닌 값. */
    skippedCount: number
    /** 같은 주소가 다시 나온 건수(첫 등장만 사용). */
    dupCount: number
  }
}

/** DB 와 비교한 결과. */
export type SoldoutUploadDiff = { added: number; kept: number; removed: number }

export type SoldoutRow = {
  id: number
  matCode: string
  productName: string
  channel: string
  url: string
  /** null = 아직 확인 안 함(확인 대상이 아닌 채널 포함). */
  status: TargetStatus | null
  statusSince: string | null
  /** 판독 함수가 있는 채널인지. false 면 배치가 확인하지 않는다. */
  supported: boolean
}

export type SoldoutDashboard = {
  rows: SoldoutRow[]
  /** 마지막으로 끝난 확인 시각. 한 번도 없으면 null. */
  lastCheckedAt: string | null
  /** 마지막 확인 후 지난 시간. */
  hoursSinceCheck: number | null
  /** 마지막 확인이 실패로 끝났으면 그 사유. */
  lastError: string | null
  /** 목록에 주소가 마지막으로 추가된 시각. */
  lastRegisteredAt: string | null
}
