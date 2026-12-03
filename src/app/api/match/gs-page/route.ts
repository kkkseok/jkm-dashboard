/**
 * GS샵 페이지 중계 (이미지 대조 배치 전용).
 *
 * GS샵은 해외 IP(GitHub Actions)에 상품 페이지 대신 오류 페이지를 돌려준다(2026-10-28 확인).
 * 배치는 GS 페이지 HTML 과, 해외 IP 를 막는 판매사 이미지 서버의 상세 이미지를 이 엔드포인트를 거쳐 서울 리전에서 받아 간다.
 * (이미지: jkman.mycafe24.com 이 Actions 에 403 — 2026-11-30 확인. 배치는 직접 받기에 실패한 이미지만 여기로 보낸다.)
 * 리전은 vercel.json `regions: ["icn1"]` (프로젝트 함수 리전)로 지정한다.
 * edge + preferredRegion 'icn1' 은 실제로 sin1(싱가포르)에서 실행돼 쓰지 않는다(2026-10-28 x-vercel-id 로 확인).
 *
 * 보호: x-match-proxy-key 헤더 = MATCH_PROXY_KEY (Vercel 환경변수 / GitHub Secret 동일 값).
 *       허용 URL 은 GS 상품 페이지·상세 페이지(prdDesc.gs), 품절 확인 배치의 해외 IP 차단 채널 상품 페이지,
 *       카페24 호스팅의 이미지 파일뿐 — 임의 URL 중계(오픈 프록시) 방지.
 *       목록은 src/lib/match/proxy.ts.
 *       (2026-11-23 GS 구조 변경으로 상세 iframe /mi15/prd/prdImgDesc.gs → /prd/prdDesc.gs)
 */

import { PROXY_IMAGE_ALLOWED, PROXY_PAGE_ALLOWED as ALLOWED } from '@/lib/match/proxy'
import { statusRequest } from '@/lib/soldout/read'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

/** 실행 리전 — 중계가 실제로 서울(icn1)에서 도는지 진단용. 모든 응답에 붙인다. */
const regionHeader = () => ({ 'x-proxy-region': process.env.VERCEL_REGION ?? 'unknown' })

export async function GET(request: Request) {
  const key = process.env.MATCH_PROXY_KEY
  if (!key || request.headers.get('x-match-proxy-key') !== key) {
    return new Response('forbidden', { status: 403, headers: regionHeader() })
  }
  const target = new URL(request.url).searchParams.get('url') ?? ''
  if (PROXY_IMAGE_ALLOWED.test(target)) return proxyImage(target)
  if (!ALLOWED.test(target)) {
    return new Response('url not allowed', { status: 400, headers: regionHeader() })
  }

  const referer = new URL(request.url).searchParams.get('referer')
  // 품절 확인에서 상태를 별도 요청으로 주는 채널(KT알파)은 그 요청을 대신 보낸다. 그 밖의 주소는 그대로 GET.
  const { url, json } = statusRequest(target)
  const res = await fetch(url, {
    method: json === undefined ? 'GET' : 'POST',
    headers: {
      'User-Agent': UA,
      ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(referer && ALLOWED.test(referer) ? { Referer: referer } : {}),
    },
    body: json === undefined ? undefined : JSON.stringify(json),
    cache: 'no-store',
  })
  return new Response(await res.text(), {
    status: res.status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      ...regionHeader(),
    },
  })
}


/** 이미지 중계 — 본문을 그대로 흘려보낸다(큰 상세 이미지가 응답 크기 제한에 걸리지 않게). 리다이렉트는 따라가지 않는다. */
async function proxyImage(target: string): Promise<Response> {
  const res = await fetch(target, { headers: { 'User-Agent': UA }, cache: 'no-store', redirect: 'manual' })
  const type = res.headers.get('content-type') ?? ''
  if (res.ok && !type.startsWith('image/')) {
    return new Response('not an image', { status: 502, headers: regionHeader() })
  }
  return new Response(res.ok ? res.body : null, {
    status: res.ok ? 200 : res.status >= 400 ? res.status : 502,
    headers: { 'content-type': type || 'application/octet-stream', ...regionHeader() },
  })
}
