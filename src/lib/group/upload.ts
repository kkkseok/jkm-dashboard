/**
 * 클라이언트 → Server Action 청크 업로드 헬퍼.
 *
 * 파싱 결과를 청크로 나눠 임시 보관(stageGroupChunk)한 뒤, 마지막에 한 번에 확정(commit)한다.
 * 대량은 청크로 나눠 Server Action body 제한(1MB)을 회피. 확정 전에 끊기면 실제 데이터는 그대로다.
 * UI 컴포넌트에서 호출하며, onProgress 로 진행률을 표시한다(확정 단계는 마지막 1건으로 친다).
 *   - 상품 마스터 원본: 브랜드별 (그 브랜드만 교체)
 *   - ERP 코드표: 공통 (전체 교체)
 */

import { groupBrandErpLookup, groupBrandLabel, type GroupBrand } from './brands'
import {
  checkErpCoverage,
  findMarketConflicts,
  commitGroupErpUpload,
  commitGroupMarketUpload,
  stageGroupChunk,
} from './actions'
import type {
  BundleItemInput,
  ErpCoverage,
  MarketMapInput,
  ProductInfoParseResult,
} from './types'

/** 한 청크 행 수. 마켓맵 7컬럼 × 2000 = 14,000 파라미터 (<65535), payload <1MB. */
const CHUNK_SIZE = 2000
/** 미리보기 확인(코드 목록만 보냄) 청크. */
const CHECK_CHUNK_SIZE = 10_000

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

/** 브랜드 파서 공통 결과 형태 (CJ ProductMasterParseResult / 밸루어 VelourMasterParseResult). */
type MasterData = { marketRows: MarketMapInput[]; bundleRows: BundleItemInput[] }

/**
 * 업로드 미리보기용 DB 확인 — 파싱 직후 호출.
 *   1) 다른 브랜드와 마켓코드가 겹치면 **에러로 막는다** (적재가 중간에 멈추면 그 브랜드가 빈 채로 남는다).
 *   2) 마스터가 쓰는 코드의 공통 ERP 코드표 등록 여부(없으면 그룹 생성 시 미매핑) — 경고용.
 */
export async function checkMasterAgainstDb(
  brand: GroupBrand,
  parsed: MasterData,
  erpKeys: string[],
): Promise<ErpCoverage> {
  const codes = parsed.marketRows.map((r) => r.marketCode)
  const conflicts: { marketCode: string; brand: string }[] = []
  for (const c of chunk(codes, CHECK_CHUNK_SIZE)) conflicts.push(...(await findMarketConflicts(brand, c)))
  if (conflicts.length > 0) {
    const sample = conflicts
      .slice(0, 5)
      .map((c) => `${c.marketCode}(${c.brand === 'cj' || c.brand === 'velour' ? groupBrandLabel(c.brand) : c.brand})`)
      .join(', ')
    throw new Error(
      `다른 브랜드에 이미 등록된 마켓코드가 ${conflicts.length}개 있어 등록할 수 없습니다: ${sample}. ` +
        '마켓코드는 브랜드를 통틀어 하나의 상품만 가리켜야 합니다. 마스터 파일을 확인하세요.',
    )
  }
  return checkErpCoverage(groupBrandErpLookup(brand), erpKeys)
}

/** 상품 마스터 원본 적재 — 그 브랜드의 group_market_map + group_bundle_item 만 교체. */
export async function uploadProductMasterData(
  brand: GroupBrand,
  parsed: MasterData,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const uploadId = crypto.randomUUID()
  const total = parsed.marketRows.length + parsed.bundleRows.length + 1
  let done = 0
  for (const [i, c] of chunk(parsed.marketRows, CHUNK_SIZE).entries()) {
    await stageGroupChunk(uploadId, 'market', i, c)
    done += c.length
    onProgress?.(done, total)
  }
  for (const [i, c] of chunk(parsed.bundleRows, CHUNK_SIZE).entries()) {
    await stageGroupChunk(uploadId, 'bundle', i, c)
    done += c.length
    onProgress?.(done, total)
  }
  await commitGroupMarketUpload(brand, uploadId, {
    market: parsed.marketRows.length,
    bundle: parsed.bundleRows.length,
  })
  onProgress?.(total, total)
}

/** ERP 코드표(공통) 적재 — group_erp_code 전체 교체. */
export async function uploadProductInfoData(
  parsed: ProductInfoParseResult,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const uploadId = crypto.randomUUID()
  const total = parsed.erpRows.length + 1
  let done = 0
  for (const [i, c] of chunk(parsed.erpRows, CHUNK_SIZE).entries()) {
    await stageGroupChunk(uploadId, 'erp', i, c)
    done += c.length
    onProgress?.(done, total)
  }
  await commitGroupErpUpload(uploadId, parsed.erpRows.length)
  onProgress?.(total, total)
}
