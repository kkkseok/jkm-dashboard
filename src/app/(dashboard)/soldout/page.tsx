import { connection } from "next/server"
import { getSoldoutDashboard } from "@/lib/soldout/actions"
import { SoldoutClient } from "./soldout-client"

/** 마지막 확인이 이보다 오래되면 경고 (매일 06:00 KST 실행 기준, 지연·실패 감지). */
const STALE_HOURS = 36

/**
 * 품절 관리.
 *
 * 채널 상품 페이지의 판매 상태를 보여 준다. 확인은 GitHub Actions 배치(scripts/soldout/run.ts)가 하고,
 * 이 화면은 DB 를 읽고 목록 엑셀만 올린다. 회사 구분 없이 JKM 전용이다.
 *
 * connection(): 배치로 계속 바뀌는 데이터라 요청마다 렌더한다.
 */
export default async function SoldoutPage() {
  await connection()
  const data = await getSoldoutDashboard()
  const stale = data.rows.length > 0 && (data.hoursSinceCheck == null || data.hoursSinceCheck > STALE_HOURS)
  return <SoldoutClient data={data} stale={stale} />
}
