import { getCompany } from "@/lib/company/server"
import { MinusAnalyzeClient } from "./minus-analyze-client"

/**
 * 마이너스 매출이익률 분석 페이지.
 *
 * Server Component — cal_amount 조회는 "분석 시작" 시점에 클라이언트가
 * getCalAmountMap(company) Server Action 을 호출하는 패턴.
 *
 * 회사별 분리(2026-11): 선택 회사(쿠키)를 `key` 로 걸어, 회사를 바꾸면 분석 화면이
 * 통째로 새로 마운트된다 → 그 회사의 마지막 분석이 복원되고 업로드 슬롯·필터도 초기화.
 * 분석 중 회사를 바꾸면 진행 중이던 분석은 버려진다(다른 회사 결과로 저장되지 않음).
 *
 * 큰 엑셀 두 개를 업로드 → 클라이언트사이드에서 SheetJS 파싱 → enrichMinusData()
 * 호출 → KPI/테이블 렌더. 서버로 파일을 보내지 않아 Vercel 함수 타임아웃(10s) 회피.
 *
 * 명세: _workspace/02_uiux_minus.md §4 (v1.1)
 */
export default async function MinusPage() {
  const company = await getCompany()
  return <MinusAnalyzeClient key={company} company={company} />
}
