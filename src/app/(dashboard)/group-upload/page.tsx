import { getGroupSourceStatus } from "@/lib/group/actions"
import { groupBrandsOf } from "@/lib/group/brands"
import { getCompany } from "@/lib/company/server"
import { GroupUploadClient } from "./group-upload-client"

/**
 * 그룹 업로드 생성 페이지.
 *
 * no_mapping.xlsx(매핑 안 된 주문, 브랜드가 섞인 한 파일)를 올리면 group_market_map/group_bundle_item/
 * group_erp_code 로 매핑해 group_upload.xlsx(그룹 상품 등록 파일)를 만들어 다운로드한다.
 * 소스는 /group-sources 에서 미리 적재돼 있어야 한다.
 *
 * 회사(2026-12): 마켓코드 조회를 헤더에서 고른 회사의 브랜드 안으로 한정한다.
 * 회사를 `key` 로 걸어 회사를 바꾸면 화면이 새로 마운트된다(이전 회사 결과가 남지 않게).
 */
export default async function GroupUploadPage() {
  const [company, status] = await Promise.all([getCompany(), getGroupSourceStatus()])
  const brands = groupBrandsOf(company)
  const sourceReady =
    status.erp.count > 0 && brands.some((b) => status.brands[b.key].marketCount > 0)
  return (
    <GroupUploadClient
      key={company}
      company={company}
      sourceReady={sourceReady}
      status={status}
    />
  )
}
