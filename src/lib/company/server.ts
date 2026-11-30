import { cookies } from 'next/headers'
import { COMPANY_COOKIE, parseCompany, type Company } from './index'

/**
 * 현재 요청의 선택 회사(쿠키). **서버 전용** — Server Component / Server Action 에서만 호출.
 * (`next/headers` 를 쓰므로 클라이언트 컴포넌트에서 import 하면 빌드가 실패한다.)
 */
export async function getCompany(): Promise<Company> {
  const store = await cookies()
  return parseCompany(store.get(COMPANY_COOKIE)?.value)
}
