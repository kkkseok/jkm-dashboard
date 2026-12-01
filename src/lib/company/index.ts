/**
 * 회사(사업자) 구분 — 2026-11, JKM / 투윙스 분기.
 *
 * 같은 회사·다른 사업자라 사방넷·ERPia·상품 마스터(/products)는 **공용**이고,
 * 후정산금(cal_amount)·마이너스 분석·그룹(/group-sources, /group-upload)이 회사별로 나뉜다.
 * 그룹은 회사 → 브랜드(1:N, `src/lib/group/brands`) 2단이며, 그룹 ERP 코드표는 전 브랜드 공통이다(2026-12).
 * 선택은 헤더 전환 버튼 → 쿠키(`COMPANY_COOKIE`)에 저장해 새로고침·다음 방문에도 유지한다.
 * 선택 상태는 전역이지만, 전환 버튼은 회사별로 갈리는 페이지(`COMPANY_SCOPED_PATHS`)에서만 보인다
 * — 공용 페이지에서 바꿔도 데이터가 그대로라 "투윙스 데이터를 보고 있다"는 오해를 준다(2026-12).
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

/**
 * 회사 선택이 데이터에 영향을 주는 페이지. 헤더 전환 버튼은 여기서만 보인다.
 * 페이지가 회사별로 나뉘면(예: 그룹) 실제로 회사를 읽기 시작할 때 경로를 추가한다.
 */
export const COMPANY_SCOPED_PATHS = ['/minus', '/cal-amount', '/group-sources', '/group-upload'] as const

/** 경로가 회사별 페이지(또는 그 하위 경로)인지. */
export function isCompanyScopedPath(pathname: string): boolean {
  return COMPANY_SCOPED_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}
