/**
 * 그룹 매핑 소스 파서 공용 유틸 — 브랜드별 파서(CJ `parse.ts` / 밸루어 `parse-velour.ts`)가 같이 쓴다.
 */

import { MARKET_CODE_RE } from './mapping'

export const norm = (v: unknown): string => (v == null ? '' : String(v).trim())

/** 헤더 비교용 정규화 — 공백(줄바꿈 포함) 전부 제거. */
export const normHeader = (v: unknown): string => norm(v).replace(/\s+/g, '')

/** 정수 파싱. 빈/비정수 → null. */
export function parseIntOrNull(v: unknown): number | null {
  const n = Number.parseInt(norm(v), 10)
  return Number.isFinite(n) ? n : null
}

/** 경고 배열에 같은 prefix 의 경고를 최대 cap 개까지만 추가한다. */
export function pushSample(warnings: string[], prefix: string, msg: string, cap: number) {
  const count = warnings.filter((w) => w.startsWith(prefix)).length
  if (count < cap) warnings.push(`${prefix}${msg}`)
}

/**
 * 채널 셀 값 → 마켓코드 목록 (2026-12, 사용자 확정).
 *
 * 한 상품이 같은 채널에 마켓코드를 여러 개 가지면 셀 하나에 공백으로 이어 적는다
 * (예: `"LO2514729941 LO2575819608"`). 예전엔 셀 전체를 MARKET_CODE_RE 로 검사해
 * 공백 때문에 **둘 다** 탈락했다(261001 기준 CJ 21칸) → 공백으로 나눠 각각 적재한다.
 *
 *   - 괄호 안 값은 담당자 관리용 메모라 무시한다: `"51169321 (5745893)"` → `["51169321"]`
 *   - `등록안함` / `260810-등록요` 같은 상태 텍스트는 나눠도 MARKET_CODE_RE 에 안 맞아 지금처럼 제외.
 */
export function splitMarketCodes(cell: unknown): string[] {
  return norm(cell)
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .filter((t) => t !== '' && MARKET_CODE_RE.test(t))
}
