/**
 * 이미지 대조 배치: 수집 → 공통 이미지 제외 → 해시 게이트 → AI 판정 → 기록.
 *
 * 흐름: match_pair 전체 → CJ/GS 페이지 수집 → 이미지 해시 → GS 공통 이미지 판별
 *       → 판정 기준(마지막 AI 판정 check) 대비 변경 여부 → 바뀐 쌍만 `claude -p` 판정(./judge.ts)
 *       → match_check 기록(토큰 사용량 포함) · 상태 전이 · match_run 합계.
 * 기록은 **쌍마다 판정이 끝나는 즉시** 한다 — 실행이 중간에 끊겨도(시간 제한·한도) 끝난 판정은 남고,
 * match_run 의 to_judge / judged 가 화면의 진행 표시가 된다.
 * 설계: _workspace/01_design_image_match.md
 *
 * 실행: `pnpm tsx scripts/match/run.ts [--only 자재코드,…] [--full] [--no-judge] [--judge-model sonnet] [--judge-limit 30]`
 *   --only         지정한 자재코드만 처리 (공통 이미지는 DB 에 저장된 목록을 사용)
 *   --full         상세 이미지 URL 캐시를 쓰지 않고 전부 다시 내려받는다
 *   --no-judge     수집·게이트만 (판정 필요 쌍은 다음 실행으로 미룸)
 *   --judge-model  판정 모델 (기본 MATCH_JUDGE_MODEL 또는 sonnet)
 *   --judge-limit  1회 판정 상한 (기본 MATCH_JUDGE_LIMIT 또는 1000 = 사실상 전체) — 넘는 쌍은 다음 실행으로
 * 환경변수: DATABASE_URL_UNPOOLED (Supabase Session Pooler 5432)
 *           판정 인증은 Claude Code 구독(로컬 로그인 / Actions 는 CLAUDE_CODE_OAUTH_TOKEN)
 *
 * 로그는 GitHub Actions(공개 저장소)에서 공개되므로 자재코드·건수만 찍는다.
 */
import { config } from 'dotenv'
config({ path: '.env.local' })
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { and, desc, eq, inArray, like } from 'drizzle-orm'
import * as schema from '../../src/db/schema'
import { matchCheck, matchCommonImage, matchPair, matchRun, matchStatusLog } from '../../src/db/schema'
import {
  describePage,
  extractCjDetail,
  extractCjThumb,
  extractGsDescHtml,
  extractGsDescUrl,
  extractGsDetail,
  extractGsThumb,
  type DetailImageRef,
} from '../../src/lib/match/extract'
import {
  combineHashes,
  decide,
  findCommonHashes,
  JUDGE_FAIL_NOTE,
  sha256,
  mergeVerdict,
  skippedVerdict,
  sortJudgeQueue,
  statusAfterVerdict,
  type GateDecision,
  type HashChanges,
  type SideHashes,
} from '../../src/lib/match/gate'
import { RULES_VERSION, type Verdict } from '../../src/lib/match/judge-rules'
import { fetchImage, isMissingImage } from './image-fetch'
import { judgePair, JudgeSkipError, type JudgeResult } from './judge'
import { MATCH_STATUSES, type MatchStatus } from '../../src/lib/match/types'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
/** 동시 요청 수 — 사이트 부하·차단 방지. */
const CONCURRENCY = 4
const TIMEOUT_MS = 20_000
const RETRIES = 2
/** 공통 이미지: 활성 GS 상품의 30% 이상(최소 3개)에 등장. 수집 상품이 적으면 DB 목록 사용. */
const COMMON = { ratio: 0.3, minCount: 3, minProducts: 10 }
/**
 * AI 판정 — 1회 상한. 대기 중인 쌍을 한 번에 판정하도록 등록 규모(약 500쌍)를 덮는 값으로 둔다.
 * 실측(2026-11-26, 150쌍): 쌍당 토큰 약 2만 2천, Max 구독 5시간 세션의 약 11%p·주간의 약 1%p(상한 추정)
 * → 484쌍 전체를 다시 판정해도 세션의 35%p 안팎. 한도에 닿으면 판정을 멈추고 남은 쌍은 다음 실행이 이어간다.
 * 줄이려면 --judge-limit 또는 MATCH_JUDGE_LIMIT.
 */
const DEFAULT_JUDGE_MODEL = 'sonnet'
const DEFAULT_JUDGE_LIMIT = 1000
const JUDGE_CONCURRENCY = 2

type DetailImage = DetailImageRef & { hash: string | null; common?: boolean }

type Collected = {
  cjThumbUrl: string
  gsThumbUrl: string
  cjThumbHash: string
  gsThumbHash: string
  cjDetail: DetailImage[]
  gsDetail: DetailImage[]
}

// ── 요청 ─────────────────────────────────────────────

/** 동시 실행 수 제한. */
function limiter(n: number) {
  let active = 0
  const queue: (() => void)[] = []
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= n) await new Promise<void>((r) => queue.push(r))
    active++
    try {
      return await fn()
    } finally {
      active--
      queue.shift()?.()
    }
  }
}
const limit = limiter(CONCURRENCY)

async function request(url: string, referer?: string): Promise<Response> {
  let lastErr: unknown
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      const res = await limit(() =>
        fetch(url, {
          headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        }),
      )
      if (res.ok) return res
      lastErr = new Error(`HTTP ${res.status}`)
      if (res.status === 404) break // 재시도해도 같음
    } catch (e) {
      lastErr = e
    }
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
}

/**
 * GS샵 페이지는 해외 IP 에 오류 페이지를 준다 → MATCH_GS_PROXY_URL 이 있으면 서울 리전 중계
 * (src/app/api/match/gs-page) 를 거친다. 로컬(국내)에서는 비워 두면 직접 요청.
 */
const GS_PROXY = process.env.MATCH_GS_PROXY_URL
const GS_PAGE_RE = /^https:\/\/www\.gsshop\.com\//

async function getText(url: string, referer?: string): Promise<string> {
  if (GS_PROXY && GS_PAGE_RE.test(url)) {
    const q = new URLSearchParams({ url, ...(referer ? { referer } : {}) })
    const res = await limit(() =>
      fetch(`${GS_PROXY}?${q}`, {
        headers: { 'x-match-proxy-key': process.env.MATCH_PROXY_KEY ?? '' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    )
    if (!res.ok) throw new Error(`GS 중계 HTTP ${res.status} (${res.headers.get('x-proxy-region') ?? '-'})`)
    return res.text()
  }
  return (await request(url, referer)).text()
}
const getHash = async (url: string, referer?: string) =>
  sha256(new Uint8Array(await fetchImage(url, async () => Buffer.from(await (await request(url, referer)).arrayBuffer()))))

/** 상세 이미지 해시. 같은 URL 은 직전 수집 해시를 재사용(cache) — CJ 는 업로드마다 새 파일명, GS 는 리소스별 토큰 URL. */
async function hashDetail(
  side: 'CJ' | 'GS',
  refs: DetailImageRef[],
  cache: Map<string, string>,
  referer?: string,
): Promise<DetailImage[]> {
  return Promise.all(
    refs.map(async (r) => {
      const cached = cache.get(r.url)
      if (cached) return { ...r, hash: cached }
      try {
        return { ...r, hash: await getHash(r.url, referer) }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        // 없는 이미지(404)는 페이지에 실제로 깨져 보이는 "상태"다 → missing 으로 기록하고 판정은 진행한다.
        if (isMissingImage(e)) return { ...r, hash: null }
        // 그 밖의 실패(접속 차단·시간 초과)는 못 받은 것이다. 빠진 채로 판정하면 "본문 없음"으로 오판하므로
        // 쌍 전체를 수집 실패로 돌린다(2026-11-30: jkman.mycafe24.com 403 으로 고시 표만 판정되던 문제).
        throw new Error(`${side} 상세 이미지 내려받기 실패 — ${msg} · ${r.url}`)
      }
    }),
  )
}

async function collect(
  pair: { cjUrl: string; gsUrl: string },
  cache: Map<string, string>,
): Promise<Collected> {
  const [cjHtml, gsHtml] = await Promise.all([getText(pair.cjUrl), getText(pair.gsUrl)])
  const cjThumbUrl = extractCjThumb(cjHtml)
  if (!cjThumbUrl) throw new Error(`CJ 썸네일(og:image) 없음 — ${describePage(cjHtml)}`)
  const gsThumbUrl = extractGsThumb(gsHtml)
  if (!gsThumbUrl) throw new Error(`GS 썸네일(og:image) 없음 — ${describePage(gsHtml)}`)
  let gsDescHtml = extractGsDescHtml(gsHtml)
  if (gsDescHtml === null) {
    // 상품 페이지에 기술서가 없으면 상세 페이지(prdDesc.gs)를 따로 받는다.
    const gsDescUrl = extractGsDescUrl(gsHtml)
    if (!gsDescUrl) throw new Error(`GS 상세 기술서(prdImgDescd·prdDescUrl) 없음 — ${describePage(gsHtml)}`)
    const descPage = await getText(gsDescUrl, pair.gsUrl)
    gsDescHtml = extractGsDescHtml(descPage)
    if (gsDescHtml === null) throw new Error(`GS 상세 페이지에 기술서 없음 — ${describePage(descPage)}`)
  }

  const cjRefs = extractCjDetail(cjHtml)
  const gsRefs = extractGsDetail(gsDescHtml)
  if (gsRefs.length === 0) throw new Error('GS 상세 이미지 0장')

  // 썸네일은 URL 이 고정(GS /prod/{id}/1/1000)이라 캐시 없이 매번 내려받는다.
  const [cjThumbHash, gsThumbHash, cjDetail, gsDetail] = await Promise.all([
    getHash(cjThumbUrl),
    getHash(gsThumbUrl, pair.gsUrl),
    hashDetail('CJ', cjRefs, cache),
    hashDetail('GS', gsRefs, cache, pair.gsUrl),
  ])
  return { cjThumbUrl, gsThumbUrl, cjThumbHash, gsThumbHash, cjDetail, gsDetail }
}

// ── 메인 ─────────────────────────────────────────────

function parseArgs() {
  const args = process.argv.slice(2)
  const value = (flag: string) => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  return {
    only: value('--only')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null,
    full: args.includes('--full'),
    judge: !args.includes('--no-judge'),
    judgeModel: value('--judge-model') ?? process.env.MATCH_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL,
    judgeLimit: Number(value('--judge-limit') ?? process.env.MATCH_JUDGE_LIMIT ?? DEFAULT_JUDGE_LIMIT),
  }
}
type Opts = ReturnType<typeof parseArgs>

const isStatus = (s: string): s is MatchStatus => (MATCH_STATUSES as readonly string[]).includes(s)

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED
  if (!url) throw new Error('DATABASE_URL_UNPOOLED is not set.')
  const sql = postgres(url, { max: 4 })
  const db = drizzle(sql, { schema })
  const opts = parseArgs()
  const { only, full } = opts

  const pairs = await db
    .select()
    .from(matchPair)
    .where(only ? inArray(matchPair.matCode, only) : undefined)
    .orderBy(matchPair.id)
  const [run] = await db.insert(matchRun).values({ total: pairs.length }).returning({ id: matchRun.id })
  console.log(`[run ${run.id}] 대상 ${pairs.length}쌍${full ? ' (--full)' : ''}`)
  try {
    await processRun(db, run.id, pairs, opts)
  } catch (e) {
    // 실패를 숨기지 않는다 — match_run 에 남기고 프로세스도 실패로 끝낸다(Actions 빨간불).
    await db
      .update(matchRun)
      .set({ finishedAt: new Date(), error: (e instanceof Error ? e.message : String(e)).slice(0, 1000) })
      .where(eq(matchRun.id, run.id))
    throw e
  } finally {
    await sql.end()
  }
}

type Db = ReturnType<typeof drizzle<typeof schema>>
type PairRow = typeof matchPair.$inferSelect

async function processRun(db: Db, runId: number, pairs: PairRow[], opts: Opts) {
  const run = { id: runId }
  const { full } = opts

  // 쌍별 직전 정상 check(URL→해시 캐시) / 마지막 판정 check(baseline)
  const pairIds = pairs.map((p) => p.id)
  const prevChecks = pairIds.length
    ? await db
        .select()
        .from(matchCheck)
        .where(and(inArray(matchCheck.pairId, pairIds), eq(matchCheck.fetchOk, true)))
        .orderBy(desc(matchCheck.createdAt))
    : []
  const lastOk = new Map<number, (typeof prevChecks)[number]>()
  const lastJudged = new Map<number, (typeof prevChecks)[number]>()
  for (const c of prevChecks) {
    if (!lastOk.has(c.pairId)) lastOk.set(c.pairId, c)
    if (c.judged && !lastJudged.has(c.pairId)) lastJudged.set(c.pairId, c)
  }

  // 1) 수집
  const results = new Map<number, Collected | Error>()
  let done = 0
  await Promise.all(
    pairs.map(async (p) => {
      const cache = new Map<string, string>()
      const prev = lastOk.get(p.id)
      if (prev && !full) {
        for (const img of [...((prev.cjDetail as DetailImage[]) ?? []), ...((prev.gsDetail as DetailImage[]) ?? [])]) {
          if (img.hash) cache.set(img.url, img.hash)
        }
      }
      try {
        results.set(p.id, await collect(p, cache))
      } catch (e) {
        results.set(p.id, e instanceof Error ? e : new Error(String(e)))
      }
      done++
      if (done % 20 === 0 || done === pairs.length) console.log(`  수집 ${done}/${pairs.length}`)
    }),
  )

  // 2) GS 공통 이미지 — 이번 수집이 충분하면 새로 계산해 저장, 아니면 DB 목록 사용
  const okResults = [...results.values()].filter((r): r is Collected => !(r instanceof Error))
  let common: Set<string>
  if (okResults.length >= COMMON.minProducts) {
    const counted = findCommonHashes(
      okResults.map((r) => r.gsDetail.map((d) => d.hash)),
      COMMON,
    )
    common = new Set(counted.keys())
    await db.transaction(async (tx) => {
      await tx.delete(matchCommonImage)
      if (counted.size > 0) {
        await tx
          .insert(matchCommonImage)
          .values([...counted].map(([hash, occurrences]) => ({ hash, occurrences })))
      }
    })
    console.log(`  공통 이미지 ${common.size}종 갱신 (GS ${okResults.length}개 기준)`)
  } else {
    common = new Set((await db.select({ hash: matchCommonImage.hash }).from(matchCommonImage)).map((r) => r.hash))
    console.log(`  공통 이미지 ${common.size}종 (DB 목록 사용 — 수집 ${okResults.length}개 < ${COMMON.minProducts})`)
  }

  // 3) 게이트
  const now = new Date()
  const tally = {
    fetched: 0,
    failed: 0,
    toJudge: 0,
    judged: 0,
    deferred: 0,
    skipped: 0,
    judgeFailed: 0,
    keep: 0,
    unfixed: 0,
    changedSincePrev: 0,
  }
  const logStatus = (pairId: number, from: MatchStatus, to: MatchStatus, note: string) =>
    db.insert(matchStatusLog).values({ pairId, fromStatus: from, toStatus: to, actor: 'batch', note: note.slice(0, 300) })

  type Entry = {
    p: PairRow
    status: MatchStatus
    r: Collected
    gsDetail: DetailImage[]
    current: SideHashes
    decision: GateDecision
    /** 기준(마지막 판정) 대비 해시 변경 — 재판정 시 바뀐 영역만 새 판정을 받는 데 쓴다. */
    changes: HashChanges | null
    prevVerdict: Verdict | null
    judge?: JudgeResult
    /** AI 에 넣을 수 없어 판정 보류로 돌린 쌍의 판정(JudgeSkipError). */
    skipped?: Verdict
  }
  const entries: Entry[] = []

  for (const p of pairs) {
    const r = results.get(p.id)!
    let status: MatchStatus = isStatus(p.status) ? p.status : 'new'

    if (r instanceof Error) {
      tally.failed++
      await db.insert(matchCheck).values({ pairId: p.id, runId: run.id, fetchOk: false, fetchError: r.message.slice(0, 500) })
      if (status !== 'error') await logStatus(p.id, status, 'error', r.message)
      await db
        .update(matchPair)
        .set({ status: 'error', statusChangedAt: status === 'error' ? p.statusChangedAt : now, lastCheckedAt: now, updatedAt: now })
        .where(eq(matchPair.id, p.id))
      console.log(`  ${p.matCode} 수집 실패: ${r.message.slice(0, 120)}`)
      continue
    }
    tally.fetched++

    // 수집 실패에서 회복 → 실패 직전 상태로 복원
    if (status === 'error') {
      const [log] = await db
        .select({ from: matchStatusLog.fromStatus })
        .from(matchStatusLog)
        .where(and(eq(matchStatusLog.pairId, p.id), eq(matchStatusLog.toStatus, 'error')))
        .orderBy(desc(matchStatusLog.createdAt))
        .limit(1)
      const restored = log?.from && isStatus(log.from) && log.from !== 'error' ? log.from : 'new'
      await logStatus(p.id, status, restored, '수집 회복')
      status = restored
    }

    const gsDetail = r.gsDetail.map((d) => (d.hash && common.has(d.hash) ? { ...d, common: true } : d))
    const current: SideHashes = {
      cjThumb: r.cjThumbHash,
      gsThumb: r.gsThumbHash,
      cjDetail: combineHashes(r.cjDetail.map((d) => d.hash)),
      gsDetail: combineHashes(gsDetail.filter((d) => !d.common).map((d) => d.hash)),
    }
    const toSide = (c: (typeof prevChecks)[number] | undefined): SideHashes | null =>
      c && c.cjThumbHash && c.gsThumbHash && c.cjDetailHash && c.gsDetailHash
        ? { cjThumb: c.cjThumbHash, gsThumb: c.gsThumbHash, cjDetail: c.cjDetailHash, gsDetail: c.gsDetailHash }
        : null

    const prevSide = toSide(lastOk.get(p.id))
    if (prevSide && JSON.stringify(prevSide) !== JSON.stringify(current)) tally.changedSincePrev++

    const baseline = lastJudged.get(p.id)
    // 확인자가 직접 정한 쌍은 규칙 변경만으로는 재판정하지 않는다(이미지가 바뀌면 재판정) — 사용자 확정 2026-10-28.
    const rulesChanged = !!baseline && baseline.rulesVersion !== RULES_VERSION && !p.humanDecidedAt
    const { decision, changes } = decide(status, toSide(baseline), current, rulesChanged)
    if (decision.kind === 'judge') tally.toJudge++
    else if (decision.kind === 'keep') tally.keep++
    else {
      tally.unfixed++
      await logStatus(p.id, status, 'unfixed', '처리 완료 후 변경 없음')
      status = 'unfixed'
    }
    entries.push({
      p,
      status,
      r,
      gsDetail,
      current,
      decision,
      changes,
      prevVerdict: (baseline?.verdict as Verdict | null) ?? null,
    })
    console.log(
      `  ${p.matCode} CJ 상세 ${r.cjDetail.length}장 · GS 상세 ${gsDetail.length}장(공통 ${gsDetail.filter((d) => d.common).length}) → ${decision.kind}${decision.kind === 'judge' ? `(${decision.reason})` : ''}`,
    )
  }

  // 기록 — 쌍 1개의 수집·판정 결과를 match_check 에 남기고 상태를 바꾼다. 판정이 끝나는 대로 바로 부른다.
  const sum = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, apiEquivUsd: 0 }
  const recorded = new Set<number>()
  async function record(e: Entry) {
    if (recorded.has(e.p.id)) return
    recorded.add(e.p.id)
    const { p, r, current, judge } = e
    let status = e.status
    /** 판정 불가 결과를 상태에 반영했는지 (확인자 판정을 유지한 경우 false). */
    let skipApplied = false
    if (judge) {
      tally.judged++
      const next = statusAfterVerdict(status, judge.verdict)
      if (next !== status) await logStatus(p.id, status, next, judge.verdict.summary)
      status = next
      for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += judge.usage[k]
    } else if (e.skipped) {
      tally.skipped++
      // 확인자가 이미 정한 쌍은 그 판정을 유지한다(이미지가 바뀌어 다시 걸린 경우만 보류로).
      if (!p.humanDecidedAt || e.changes) {
        skipApplied = true
        const next = statusAfterVerdict(status, e.skipped)
        if (next !== status) await logStatus(p.id, status, next, e.skipped.summary)
        status = next
      }
    } else if (e.decision.kind === 'judge') {
      tally.deferred++
    }
    const verdict = judge?.verdict ?? e.skipped

    await db.insert(matchCheck).values({
      pairId: p.id,
      runId: run.id,
      fetchOk: true,
      cjThumbUrl: r.cjThumbUrl,
      gsThumbUrl: r.gsThumbUrl,
      cjThumbHash: current.cjThumb,
      gsThumbHash: current.gsThumb,
      cjDetailHash: current.cjDetail,
      gsDetailHash: current.gsDetail,
      cjDetail: r.cjDetail,
      gsDetail: e.gsDetail,
      // 판정 불가(skipped)도 판정으로 기록해 해시 기준을 만든다 — 이미지가 바뀌기 전까지 다시 시도하지 않는다.
      judged: !!verdict,
      ...(verdict && { verdict, rulesVersion: RULES_VERSION }),
      ...(judge && {
        model: judge.usage.model,
        inputTokens: judge.usage.inputTokens,
        outputTokens: judge.usage.outputTokens,
        cacheCreationTokens: judge.usage.cacheCreationTokens,
        cacheReadTokens: judge.usage.cacheReadTokens,
        apiEquivUsd: judge.usage.apiEquivUsd.toFixed(4),
        judgeMs: judge.usage.judgeMs,
      }),
    })
    await db
      .update(matchPair)
      .set({
        status,
        statusChangedAt: p.status === status ? p.statusChangedAt : now,
        lastCheckedAt: now,
        lastSuccessAt: now,
        updatedAt: now,
        // AI 가 다시 판정했으면(= 이미지 변경 또는 첫 판정) 확인자 판정 표시는 지운다.
        ...(judge && { lastJudgedAt: now, diffSummary: judge.verdict.summary, humanDecidedAt: null }),
        ...(e.skipped && {
          lastJudgedAt: now,
          ...(skipApplied && { diffSummary: e.skipped.summary, humanDecidedAt: null }),
        }),
      })
      .where(eq(matchPair.id, p.id))
  }
  /** 진행 상황을 match_run 에 반영 — 화면이 판정 중에도 몇 쌍 끝났는지 볼 수 있게. */
  const pushProgress = () =>
    db
      .update(matchRun)
      .set({
        judged: tally.judged,
        inputTokens: sum.inputTokens,
        outputTokens: sum.outputTokens,
        cacheCreationTokens: sum.cacheCreationTokens,
        cacheReadTokens: sum.cacheReadTokens,
        apiEquivUsd: sum.apiEquivUsd.toFixed(4),
      })
      .where(eq(matchRun.id, run.id))

  // 4) AI 판정 — 급한 쌍부터(gate.sortJudgeQueue) 1회 상한까지, 동시 JUDGE_CONCURRENCY.
  //    한도·인증 오류가 나면 남은 쌍은 다음 실행으로 미룬다.
  const toJudge = opts.judge ? entries.filter((e) => e.decision.kind === 'judge') : []
  // 마지막 판정 이후 판정 실패 횟수 — 계속 실패하는 쌍은 대기열 맨 뒤로 보낸다.
  const failLogs = toJudge.length
    ? await db
        .select({ pairId: matchStatusLog.pairId, createdAt: matchStatusLog.createdAt })
        .from(matchStatusLog)
        .where(
          and(
            inArray(matchStatusLog.pairId, toJudge.map((e) => e.p.id)),
            eq(matchStatusLog.actor, 'batch'),
            like(matchStatusLog.note, `${JUDGE_FAIL_NOTE}%`),
          ),
        )
    : []
  const queue = sortJudgeQueue(
    toJudge.map((e) => ({
      e,
      id: e.p.id,
      status: e.status,
      reason: (e.decision as Extract<GateDecision, { kind: 'judge' }>).reason,
      lastJudgedAt: e.p.lastJudgedAt,
      recentFailures: failLogs.filter(
        (l) => l.pairId === e.p.id && (!e.p.lastJudgedAt || l.createdAt > e.p.lastJudgedAt),
      ).length,
    })),
  ).map((q) => q.e)
  const queued = queue.length
  let stopJudging = false
  /** AI 호출 수 — 상한은 실제 호출만 센다(판정 불가로 건너뛴 쌍은 세지 않는다). */
  let calls = 0
  async function judgeWorker() {
    while (!stopJudging && calls < opts.judgeLimit) {
      const e = queue.shift()
      if (!e) break
      calls++
      try {
        e.judge = await judgePair(
          {
            cjThumbUrl: e.r.cjThumbUrl,
            gsThumbUrl: e.r.gsThumbUrl,
            gsPageUrl: e.p.gsUrl,
            cjDetail: e.r.cjDetail,
            gsDetail: e.gsDetail.filter((d) => !d.common),
          },
          opts.judgeModel,
        )
        // 바뀐 영역만 새 판정 — 안 바뀐 영역은 직전 판정 유지(AI 판정 흔들림 방지)
        e.judge.verdict = mergeVerdict(e.prevVerdict, e.judge.verdict, e.changes)
        const v = e.judge.verdict
        const a = e.judge.align
        console.log(
          `  ${e.p.matCode} 판정 ${v.thumbnail}/${v.detail} (${Math.round(e.judge.usage.judgeMs / 1000)}s` +
            (a ? ` · 상세 조각 ${a.pieces}개, 전송 ${Math.round(((a.cjSentPx + a.gsSentPx) / (a.cjTotalPx + a.gsTotalPx)) * 100)}%` : '') +
            (e.judge.verify
              ? e.judge.verify.failed
                ? ` · 재검증 실패: ${e.judge.verify.failed}`
                : ` · 재검증 확인 ${e.judge.verify.confirmed}/엇갈림 ${e.judge.verify.rejected}/불가 ${e.judge.verify.unsure}`
              : '') +
            ')',
        )
        await record(e)
        await pushProgress()
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (err instanceof JudgeSkipError) {
          // 다시 시도해도 같은 입력 문제 → 상한을 쓰지 않고 판정 보류로 기록한다.
          calls--
          e.skipped = skippedVerdict(msg)
          console.log(`  ${e.p.matCode} 판정 불가: ${msg.slice(0, 160)}`)
          await record(e)
          continue
        }
        tally.judgeFailed++
        console.log(`  ${e.p.matCode} 판정 실패: ${msg.slice(0, 160)}`)
        // 실패를 이력에 남긴다(상태는 그대로) — 화면에서 보이고, 다음 실행의 대기열 순서에 반영된다.
        await logStatus(e.p.id, e.status, e.status, `${JUDGE_FAIL_NOTE}: ${msg}`)
        if (/limit|quota|rate|usage|credit|overloaded|auth/i.test(msg)) stopJudging = true
      }
    }
  }
  // 판정이 필요 없는 쌍은 먼저 기록하고, 이번 실행의 판정 예정 수를 남긴다(진행 표시의 분모).
  for (const e of entries) if (e.decision.kind !== 'judge') await record(e)
  await db
    .update(matchRun)
    .set({ fetched: tally.fetched, failed: tally.failed, toJudge: Math.min(queued, opts.judgeLimit) })
    .where(eq(matchRun.id, run.id))
  if (queued > 0) {
    console.log(`  판정 대기 ${queued}쌍 (모델 ${opts.judgeModel}, 1회 상한 ${opts.judgeLimit})`)
    await Promise.all(Array.from({ length: JUDGE_CONCURRENCY }, judgeWorker))
  }

  // 5) 아직 기록하지 않은 쌍(판정 실패·상한 초과로 미룬 쌍) 기록
  for (const e of entries) await record(e)

  await db
    .update(matchRun)
    .set({
      finishedAt: new Date(),
      fetched: tally.fetched,
      failed: tally.failed,
      judged: tally.judged,
      deferred: tally.deferred,
      inputTokens: sum.inputTokens,
      outputTokens: sum.outputTokens,
      cacheCreationTokens: sum.cacheCreationTokens,
      cacheReadTokens: sum.cacheReadTokens,
      apiEquivUsd: sum.apiEquivUsd.toFixed(4),
      error:
        tally.judgeFailed > 0
          ? `판정 실패 ${tally.judgeFailed}건${stopJudging ? ' (한도·인증 오류로 중단)' : ''}`
          : null,
    })
    .where(eq(matchRun.id, run.id))
  console.log(
    `[run ${run.id}] 수집 ${tally.fetched} · 실패 ${tally.failed} · 직전 대비 변경 ${tally.changedSincePrev} · 판정 필요 ${tally.toJudge} → 판정 ${tally.judged} / 미룸 ${tally.deferred} (판정 실패 ${tally.judgeFailed} · 판정 불가 ${tally.skipped}) · 유지 ${tally.keep} · 미반영 전환 ${tally.unfixed}`,
  )
  console.log(
    `  토큰 입력 ${sum.inputTokens} · 출력 ${sum.outputTokens} · 캐시생성 ${sum.cacheCreationTokens} · 캐시읽기 ${sum.cacheReadTokens} · API 환산 $${sum.apiEquivUsd.toFixed(2)}`,
  )

  // 수집이 절반 이상 실패하면 차단·구조 변경 같은 전면 장애 — 실행 자체를 실패로 끝내 Actions 에서 바로 보이게 한다.
  // (개별 상품 몇 개의 실패는 해당 쌍의 '수집 실패' 상태로만 남긴다.)
  if (pairs.length > 0 && tally.failed * 2 >= pairs.length) {
    throw new Error(`수집 실패 ${tally.failed}/${pairs.length} — 사이트 차단 또는 페이지 구조 변경 의심`)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
