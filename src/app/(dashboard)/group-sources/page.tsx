import { getGroupSourceStatus } from "@/lib/group/actions"
import { getCompany } from "@/lib/company/server"
import { GroupSourcesClient } from "./group-sources-client"

/**
 * 그룹 매핑 소스 관리 페이지.
 *
 * 2026-12 브랜드별 마스터:
 *   - 상품 마스터 원본 = **브랜드별**(파일 양식·파서가 다름) → 그 브랜드의 group_market_map /
 *     group_bundle_item 만 교체. 브랜드 선택지는 헤더에서 고른 회사의 브랜드만(회사:브랜드 1:N).
 *   - ERP 코드표(product_info.xlsx) = **전 브랜드 공통** → group_erp_code 전체 교체.
 * 기존 /products(상품 마스터, minus용)와는 별개의 그룹 업로드 전용 매핑이다.
 *
 * 회사(쿠키)를 `key` 로 걸어 회사를 바꾸면 화면이 새로 마운트된다(선택 탭·업로드 진행 상태 초기화).
 */
export default async function GroupSourcesPage() {
  const [company, status] = await Promise.all([getCompany(), getGroupSourceStatus()])
  return <GroupSourcesClient key={company} company={company} status={status} />
}
