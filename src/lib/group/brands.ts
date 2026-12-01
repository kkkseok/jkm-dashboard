/**
 * 그룹 매핑 소스의 브랜드 구분 — 2026-12, 브랜드별 상품 마스터 관리.
 *
 * **상품 마스터 원본만 브랜드별**이다. 브랜드마다 파일 양식이 달라 파서가 다르다.
 *   - cj     (CJ제일제당): `product_master_*.xlsx` — `parse.ts`
 *   - velour (밸루어)    : `밸루어_product_master_*.xlsx` — `parse-velour.ts`
 * **ERP 코드표(`product_info.xlsx`)는 전 브랜드 공통** 파일 하나다(group_erp_code, brand 없음).
 *
 * 적재는 브랜드 단위로 "그 브랜드만 비우고 새로". 그룹 생성(no_mapping)은 브랜드가 섞인 한 파일을
 * 마켓코드(전 브랜드 유일)로 해석하고, 묶음 조회는 마켓코드 행의 브랜드 안에서만 한다.
 *
 * **회사 ↔ 브랜드 = 1:N** (사용자 확정 2026-12-01). CJ제일제당·밸루어 = JKM, 투윙스 브랜드는 미정.
 * 구조 = 헤더 회사 토글(전역, 쿠키) → 페이지 안 브랜드 선택의 2단. DB 엔 company 컬럼이 없다 —
 * 브랜드 키가 전 회사 통틀어 유일하므로 회사는 여기 정의(`company`)로만 정해진다.
 *   - /group-sources: 선택 회사의 브랜드만 고를 수 있다.
 *   - /group-upload : no_mapping 해석(마켓코드 조회)을 선택 회사의 브랜드 안으로 한정한다.
 * 공통 ERP 코드표는 회사와 무관(전 브랜드 공통).
 *
 * 이 파일은 서버/클라이언트 양쪽에서 import 하는 순수 정의만 둔다 (src/lib/company 와 같은 형태).
 * DB 컬럼(group_market_map / group_bundle_item 의 brand)은 이 키를 그대로 저장한다.
 */

import { z } from 'zod'
import type { Company } from '@/lib/company'

/**
 * erpLookup — 마스터의 selfCode(마켓맵 단품 selfCode / 묶음 내품 componentSelfCode)로
 * 공통 ERP 코드표의 어느 칼럼을 찾는지.
 *   - selfCode: CJ — 마스터 `자재코드` = ERP 코드표 C열 자체코드.
 *   - erpCode : 밸루어 — 마스터에 자체코드가 없고 `Erpia 코드`가 바로 있다
 *               (ERPia 에도 밸루어 상품은 자체코드 미기입 — product_info 밸루어 273행 중 272행).
 */
export const GROUP_BRANDS = [
  { key: 'cj', label: 'CJ제일제당', company: 'jkm', erpLookup: 'selfCode' },
  { key: 'velour', label: '밸루어', company: 'jkm', erpLookup: 'erpCode' },
] as const satisfies readonly { key: string; label: string; company: Company; erpLookup: string }[]

export type GroupBrand = (typeof GROUP_BRANDS)[number]['key']
export type ErpLookup = (typeof GROUP_BRANDS)[number]['erpLookup']
export type GroupBrandDef = (typeof GROUP_BRANDS)[number]

/** 회사의 브랜드 목록 (GROUP_BRANDS 순서). 등록된 브랜드가 없으면 빈 배열(예: 투윙스). */
export function groupBrandsOf(company: Company): GroupBrandDef[] {
  return GROUP_BRANDS.filter((b) => b.company === company)
}

/** Server Action 입력 검증용 — 클라이언트가 보낸 브랜드 키를 반드시 이걸로 확인한다. */
export const groupBrandSchema = z.enum(
  GROUP_BRANDS.map((b) => b.key) as [GroupBrand, ...GroupBrand[]],
  { message: '브랜드 구분이 올바르지 않습니다' },
)

export function isGroupBrand(value: unknown): value is GroupBrand {
  return GROUP_BRANDS.some((b) => b.key === value)
}

function brandDef(brand: GroupBrand) {
  return GROUP_BRANDS.find((b) => b.key === brand)!
}

export function groupBrandLabel(brand: GroupBrand): string {
  return brandDef(brand).label
}

export function groupBrandErpLookup(brand: GroupBrand): ErpLookup {
  return brandDef(brand).erpLookup
}
