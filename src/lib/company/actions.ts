'use server'

import { cookies } from 'next/headers'
import { COMPANY_COOKIE, isCompany, type Company } from './index'

const ONE_YEAR = 60 * 60 * 24 * 365

/** 헤더 전환 버튼 → 선택 회사를 쿠키에 저장. 모르는 값은 에러로 막는다. */
export async function setCompany(company: Company): Promise<void> {
  if (!isCompany(company)) {
    throw new Error(`알 수 없는 회사입니다: ${String(company)}`)
  }
  const store = await cookies()
  store.set(COMPANY_COOKIE, company, {
    path: '/',
    maxAge: ONE_YEAR,
    sameSite: 'lax',
  })
}
