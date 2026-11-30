/**
 * 이미지 내려받기 — 직접 받기에 실패하면 서울 중계(MATCH_GS_PROXY_URL)로 한 번 더 받는다.
 *
 * 판매사 이미지 서버 중에 해외 IP 를 막는 곳이 있다(jkman.mycafe24.com: Actions 에서 403, 국내 200 — 2026-11-30 확인).
 * 수집(run.ts 해시)과 판정(judge.ts 이미지 조립)이 같은 경로를 쓰도록 여기 한 곳에 둔다.
 * 중계가 허용하는 주소는 src/lib/match/proxy.ts. 로컬(국내)에서는 MATCH_GS_PROXY_URL 을 비워 두면 직접 받기만 한다.
 */
import { PROXY_IMAGE_ALLOWED } from '../../src/lib/match/proxy'

/** 직접 받기가 막힌 것으로 확인된 호스트 — 다음부터는 재시도 없이 바로 중계로 간다. */
const blockedHosts = new Set<string>()

/** 없는 이미지(404) — 받지 못한 것이 아니라 페이지에 실제로 깨져 있는 것. */
export const isMissingImage = (e: unknown): boolean => /HTTP 404\b/.test(e instanceof Error ? e.message : String(e))

export async function fetchImage(url: string, direct: () => Promise<Buffer>): Promise<Buffer> {
  const proxy = process.env.MATCH_GS_PROXY_URL
  const canProxy = !!proxy && PROXY_IMAGE_ALLOWED.test(url)
  const host = new URL(url).host
  let directError = ''
  if (!canProxy || !blockedHosts.has(host)) {
    try {
      return await direct()
    } catch (e) {
      if (!canProxy || isMissingImage(e)) throw e
      directError = e instanceof Error ? e.message : String(e)
    }
  }
  const res = await fetch(`${proxy}?${new URLSearchParams({ url })}`, {
    headers: { 'x-match-proxy-key': process.env.MATCH_PROXY_KEY ?? '' },
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) {
    const region = res.headers.get('x-proxy-region') ?? '-'
    throw new Error(`HTTP ${res.status} (중계 ${region}${directError ? `, 직접 ${directError}` : ''})`)
  }
  blockedHosts.add(host)
  return Buffer.from(await res.arrayBuffer())
}
