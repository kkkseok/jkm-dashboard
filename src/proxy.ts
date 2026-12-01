import { NextResponse, type NextRequest } from 'next/server'
import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * 사이트 전체 접근 보호 (기본 인증, 2026-12 점검 1번).
 *
 * 화면에 로그인이 없어 운영 주소만 알면 누구나 데이터를 보고, 서버 함수(Server Action)로
 * ERP 코드표 비우기·상품 삭제·판정 실행까지 할 수 있었다. Server Action 도 페이지 경로로 오는
 * POST 요청이라 여기서 함께 막힌다.
 *
 * 환경변수(Vercel): DASHBOARD_USER, DASHBOARD_PASSWORD. 비밀번호는 영문·숫자로 둔다
 * (브라우저 기본 인증은 한글 비밀번호를 브라우저마다 다르게 보낸다).
 *   - 운영(NODE_ENV=production)에서 값이 없으면 전부 막는다(설정 누락으로 열려 버리지 않게).
 *   - 로컬 개발(pnpm dev)에서 값이 없으면 통과시킨다.
 *
 * 예외: /api/match/gs-page — 이미지 대조 배치(GitHub Actions) 전용 중계. 자체 키(x-match-proxy-key)로 보호한다.
 */

const REALM = 'Basic realm="JKM Dashboard", charset="UTF-8"'

const digest = (s: string) => createHash('sha256').update(s).digest()
/** 길이와 상관없이 같은 시간에 비교(비밀번호를 한 글자씩 맞춰 보는 공격 방지). */
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))

function unauthorized(): NextResponse {
  return new NextResponse('인증이 필요합니다.', {
    status: 401,
    headers: { 'WWW-Authenticate': REALM, 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

export function proxy(request: NextRequest): NextResponse {
  const user = process.env.DASHBOARD_USER
  const password = process.env.DASHBOARD_PASSWORD
  if (!user || !password) {
    if (process.env.NODE_ENV !== 'production') return NextResponse.next()
    return new NextResponse('접근 설정이 되어 있지 않습니다. 관리자에게 문의해 주세요.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  const header = request.headers.get('authorization') ?? ''
  const [scheme, encoded] = header.split(' ')
  if (scheme !== 'Basic' || !encoded) return unauthorized()
  let decoded: string
  try {
    decoded = Buffer.from(encoded, 'base64').toString('utf8')
  } catch {
    return unauthorized()
  }
  const sep = decoded.indexOf(':')
  if (sep < 0) return unauthorized()
  const okUser = same(decoded.slice(0, sep), user)
  const okPassword = same(decoded.slice(sep + 1), password)
  return okUser && okPassword ? NextResponse.next() : unauthorized()
}

export const config = {
  // 정적 파일과 배치 전용 중계만 제외하고 모든 요청(페이지·Server Action POST·_next/data)에 적용.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/match/gs-page).*)'],
}
