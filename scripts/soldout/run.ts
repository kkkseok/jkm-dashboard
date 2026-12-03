/**
 * 품절 확인 배치 — 채널 상품 페이지를 받아 판매 상태를 판독하고 soldout_target 에 기록한다.
 * 기획: Drive `261203_품절관리-기획_v1.1.md` / 판독 규칙: src/lib/soldout/read.ts
 *
 *   pnpm tsx scripts/soldout/run.ts [--only 도메인,…] [--dry-run]
 *
 * 운영은 .github/workflows/soldout-check.yml (매일 06:00 KST). 로컬(국내)에서는 그대로 실행하면 된다.
 * 해외 IP 를 막는 채널은 MATCH_GS_PROXY_URL 이 있을 때 서울 중계(/api/match/gs-page)를 거친다 —
 * 중계 대상은 허용 목록(src/lib/match/proxy.ts)에 있는 주소뿐이다.
 *
 * 도메인끼리는 동시에, 같은 도메인 안에서는 간격을 두고 차례로 요청한다(연속 요청을 막는 채널이 있다).
 * 결과는 한 건씩 바로 기록한다. 판독 함수가 없는 채널(2·3차)은 건너뛴다.
 * 공개 저장소라 로그에는 도메인과 건수만 남긴다.
 */

import { config } from 'dotenv'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { eq } from 'drizzle-orm'
import { soldoutRun, soldoutTarget } from '../../src/db/schema'
import { PROXY_PAGE_ALLOWED } from '../../src/lib/match/proxy'
import { isSupportedUrl, readSaleStatus, statusRequest } from '../../src/lib/soldout/read'
import type { TargetStatus } from '../../src/lib/soldout/types'

config({ path: '.env.local' })

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const TIMEOUT_MS = 25_000
const RETRIES = 2
/** 같은 도메인 요청 간격. */
const INTERVAL_MS = 2000
/**
 * 연속 요청을 막는 채널은 더 천천히. 롯데아이몰: 0.7초 간격 20건·2초 간격 15건 뒤 403(몇 분 뒤 풀림),
 * 6초 간격은 33건 모두 정상(2026-12-04 국내 실측).
 */
const INTERVAL_BY_HOST: Record<string, number> = { 'www.lotteimall.com': 6000 }
/** 판독하지 못한 건을 다시 받기 전 대기. */
const RECHECK_MS = 5000

const RELAY = process.env.MATCH_GS_PROXY_URL
const RELAY_KEY = process.env.MATCH_PROXY_KEY ?? ''

const args = process.argv.slice(2)
/** --only 도메인,… : 그 도메인(끝부분 일치)만 확인한다. 일부만 확인한 실행은 soldout_run 에 남기지 않는다(화면의 마지막 확인 시각은 전체 확인 기준). */
const ONLY = args.includes('--only') ? (args[args.indexOf('--only') + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean) : null
/** --dry-run : DB 에 기록하지 않고 결과만 출력한다(새 채널이 Actions 에서 받아지는지 볼 때). */
const DRY = args.includes('--dry-run')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 페이지 본문. 품절 안내가 4xx 로 오는 채널이 있어 상태 코드와 상관없이 본문을 돌려주고, 5xx·연결 오류만 다시 시도한다. */
async function fetchPage(pageUrl: string): Promise<{ html: string; httpStatus: number }> {
  // 대부분은 상품 페이지 그대로, 일부 채널(CJ온스타일·KT알파)은 상태를 주는 별도 요청.
  const { url, json } = statusRequest(pageUrl)
  // 중계에는 상품 페이지 주소를 넘긴다 — 중계가 같은 statusRequest 로 실제 요청을 만들어 보낸다.
  const relay = RELAY && PROXY_PAGE_ALLOWED.test(pageUrl)
  let lastErr: unknown
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt > 0) await sleep(INTERVAL_MS * attempt)
    try {
      const res = relay
        ? await fetch(`${RELAY}?url=${encodeURIComponent(pageUrl)}`, {
            headers: { 'x-match-proxy-key': RELAY_KEY },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          })
        : await fetch(url, {
            method: json === undefined ? 'GET' : 'POST',
            headers: {
              'User-Agent': UA,
              'Accept-Language': 'ko-KR,ko;q=0.9',
              Accept: 'text/html,application/json,*/*',
              ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            body: json === undefined ? undefined : JSON.stringify(json),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          })
      if (res.status < 500) return { html: await res.text(), httpStatus: res.status }
      lastErr = new Error(`HTTP ${res.status}`)
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
}

/** URL 하나 확인. 페이지를 못 받았거나 판독 신호가 없으면 'failed'(확인 실패). */
async function check(url: string): Promise<{ status: TargetStatus; evidence: string }> {
  try {
    let evidence = ''
    // 응답은 왔는데 판독하지 못하면(일시적인 차단·오류 응답) 잠시 뒤 한 번만 다시 받는다 —
    // KT알파가 90건 중 1건 HTTP 400 을 줬다(2026-12-04). 연결 오류·5xx 는 fetchPage 가 이미 다시 시도한다.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await sleep(RECHECK_MS)
      const { html, httpStatus } = await fetchPage(url)
      const reading = readSaleStatus(url, html)
      if (reading) return reading
      evidence = httpStatus === 200 ? '판독 신호 없음' : `HTTP ${httpStatus}`
    }
    return { status: 'failed', evidence }
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e))
    return { status: 'failed', evidence: `${err.name}: ${err.message}`.slice(0, 200) }
  }
}

async function main() {
  const dbUrl = process.env.DATABASE_URL_UNPOOLED
  if (!dbUrl) throw new Error('DATABASE_URL_UNPOOLED is not set.')
  if (RELAY && !RELAY_KEY) throw new Error('MATCH_GS_PROXY_URL 이 있는데 MATCH_PROXY_KEY 가 없습니다.')
  const sql = postgres(dbUrl, { max: 4 })
  const db = drizzle(sql)

  // 다른 실행(로컬 ↔ 예약)과 겹치지 않게 — 잠금은 이 연결이 끊기면(프로세스 종료 포함) 풀린다.
  const lockConn = await sql.reserve()
  const [{ locked }] = await lockConn<{ locked: boolean }[]>`select pg_try_advisory_lock(hashtext('soldout_run')) as locked`
  if (!locked) {
    lockConn.release()
    await sql.end()
    throw new Error('다른 품절 확인 실행이 진행 중입니다. 끝난 뒤 다시 실행하세요.')
  }

  const all = await db
    .select({ id: soldoutTarget.id, url: soldoutTarget.url, status: soldoutTarget.status })
    .from(soldoutTarget)
    .orderBy(soldoutTarget.sortOrder)
  const targets = all.filter(
    (t) => isSupportedUrl(t.url) && (!ONLY || ONLY.some((d) => new URL(t.url).hostname.endsWith(d))),
  )
  const byHost = Map.groupBy(targets, (t) => new URL(t.url).hostname)
  const runId =
    DRY || ONLY ? null : (await db.insert(soldoutRun).values({ total: targets.length }).returning({ id: soldoutRun.id }))[0].id
  const tag = runId === null ? `[${DRY ? '기록 안 함' : '일부만'}]` : `[run ${runId}]`
  console.log(`${tag} 대상 ${targets.length}건 · 도메인 ${byHost.size}곳${RELAY ? ' (중계 사용)' : ''}`)

  let soldout = 0
  let failed = 0
  try {
    await Promise.all(
      [...byHost].map(async ([host, list]) => {
        let s = 0
        const failures = new Map<string, number>()
        for (const [i, t] of list.entries()) {
          if (i > 0) await sleep(INTERVAL_BY_HOST[host] ?? INTERVAL_MS)
          const { status, evidence } = await check(t.url)
          const now = new Date()
          if (!DRY) {
            await db
              .update(soldoutTarget)
              // 상태가 바뀔 때만 시작 시각을 새로 찍는다 — 품절이 이어지면 처음 확인한 날이 남는다.
              .set({ status, evidence, lastCheckedAt: now, ...(status !== t.status ? { statusSince: now } : {}) })
              .where(eq(soldoutTarget.id, t.id))
          }
          if (status === 'soldout') s++
          if (status === 'failed') failures.set(evidence, (failures.get(evidence) ?? 0) + 1)
        }
        const f = [...failures.values()].reduce((a, b) => a + b, 0)
        soldout += s
        failed += f
        const why = [...failures].map(([e, n]) => `${e} ×${n}`).join(', ')
        console.log(`${host}\t${list.length}건\t품절 ${s}\t확인 실패 ${f}${why ? `\t(${why})` : ''}`)
      }),
    )
    if (runId !== null) {
      await db.update(soldoutRun).set({ finishedAt: new Date(), soldout, failed }).where(eq(soldoutRun.id, runId))
    }
    console.log(`${tag} 끝 · 품절 ${soldout} · 확인 실패 ${failed}`)
  } catch (e) {
    // 실패를 숨기지 않는다 — soldout_run 에 남기고 프로세스도 실패로 끝낸다(Actions 빨간불).
    if (runId !== null) {
      await db
        .update(soldoutRun)
        .set({ finishedAt: new Date(), soldout, failed, error: (e instanceof Error ? e.message : String(e)).slice(0, 1000) })
        .where(eq(soldoutRun.id, runId))
    }
    throw e
  } finally {
    await lockConn`select pg_advisory_unlock(hashtext('soldout_run'))`.catch(() => {})
    lockConn.release()
    await sql.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
