/**
 * 회사(사업자) 구분 — 2026-11, JKM / 투윙스 분기.
 *
 * 같은 회사·다른 사업자라 사방넷·ERPia·상품 마스터·그룹 매핑은 **공용**이고,
 * 후정산금(cal_amount)과 마이너스 분석만 회사별로 나뉜다.
 * 선택은 헤더 전환 버튼 → 쿠키(`COMPANY_COOKIE`)에 저장해 새로고침·다음 방문에도 유지한다.
 *
 * 이 파일은 서버/클라이언트 양쪽에서 import 하는 순수 정의만 둔다.
 */

import { z } from 'zod'

export const COMPANIES = [
  { key: 'jkm', label: 'JKM' },
  { key: 'twowings', label: '투윙스' },
] as const

export type Company = (typeof COMPANIES)[number]['key']

export const DEFAULT_COMPANY: Company = 'jkm'

/** Server Action 입력 검증용 — 클라이언트가 보낸 회사 키를 반드시 이걸로 확인한다. */
export const companySchema = z.enum(
  COMPANIES.map((c) => c.key) as [Company, ...Company[]],
  { message: '회사 구분이 올바르지 않습니다' },
)

export const COMPANY_COOKIE = 'company'

export function isCompany(value: unknown): value is Company {
  return COMPANIES.some((c) => c.key === value)
}

/** 쿠키 값 등 외부 입력을 회사 키로. 없거나 모르는 값이면 기본(JKM). */
export function parseCompany(value: string | null | undefined): Company {
  return isCompany(value) ? value : DEFAULT_COMPANY
}

export function companyLabel(company: Company): string {
  return COMPANIES.find((c) => c.key === company)!.label
}
