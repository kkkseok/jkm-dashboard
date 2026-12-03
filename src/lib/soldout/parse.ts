/**
 * 품절 확인 대상 목록 엑셀 파서 (클라이언트사이드).
 *
 * 헤더 이름(`자재코드`·`상품명`)으로 헤더 행을 찾고, 그 행의 나머지 열 가운데 **주소(http)가 하나라도 있는 열**을
 * 채널 열로 본다(판매가·상품번호만 있는 열은 자동으로 빠진다). 셀 하나에 주소가 여러 줄 있으면 각각 한 건.
 * 열 문자를 쓰지 않으므로 채널이 늘거나 순서가 바뀌어도 그대로 읽는다.
 */

import * as XLSX from 'xlsx'
import { decryptWorkbookBuffer } from '@/lib/minus/parse'
import { isSupportedUrl } from './read'
import type { SoldoutParseResult, SoldoutTargetInput } from './types'

const HEADERS = { matCode: '자재코드', productName: '상품명' }
const HEADER_SCAN_ROWS = 10

const norm = (v: unknown): string => (v == null ? '' : String(v).trim())
const normHeader = (v: unknown): string => norm(v).replace(/\s+/g, '')
const isUrl = (s: string): boolean => /^https?:\/\/\S+$/.test(s)

/** 워크북 버퍼(평문) → 확인 대상. 테스트에서 직접 호출한다. */
export function parseSoldoutSourceBuffer(buf: ArrayBuffer): SoldoutParseResult {
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  // 범위를 A1 부터로 강제해 배열 인덱스 = 시트 행·열 인덱스로 맞춘다(목록은 B열에서 시작한다).
  const ref = XLSX.utils.decode_range(ws['!ref'] ?? 'A1')
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: null,
    raw: true,
    blankrows: true,
    range: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: ref.e }),
  })

  const headerR = grid.slice(0, HEADER_SCAN_ROWS).findIndex((row) => {
    const names = row.map(normHeader)
    return names.includes(HEADERS.matCode) && names.includes(HEADERS.productName)
  })
  if (headerR < 0) {
    throw new Error(`헤더를 찾지 못했습니다. "${HEADERS.matCode}"와 "${HEADERS.productName}"이 한 행에 있어야 합니다.`)
  }
  const header = grid[headerR]
  const matCol = header.findIndex((v) => normHeader(v) === HEADERS.matCode)
  const nameCol = header.findIndex((v) => normHeader(v) === HEADERS.productName)

  const rows: SoldoutTargetInput[] = []
  const seen = new Set<string>()
  const urlCols = new Set<number>()
  const nonUrlByCol = new Map<number, number>()
  let dupCount = 0

  for (const row of grid.slice(headerR + 1)) {
    const matCode = norm(row[matCol])
    const productName = norm(row[nameCol])
    if (!matCode && !productName) continue // 빈 행
    for (let c = 0; c < header.length; c++) {
      // 채널명 = 헤더의 첫 줄("GSshop\n(18%)" → "GSshop")
      const channel = norm(norm(header[c]).split('\n')[0])
      if (c === matCol || c === nameCol || !channel) continue
      // 값 앞의 ' 는 엑셀에서 글자로 넣으려고 붙인 표시
      const values = norm(row[c]).split('\n').map((s) => s.trim().replace(/^'/, '')).filter(Boolean)
      for (const url of values) {
        if (!isUrl(url)) {
          nonUrlByCol.set(c, (nonUrlByCol.get(c) ?? 0) + 1)
        } else if (seen.has(url)) {
          dupCount++
        } else {
          seen.add(url)
          urlCols.add(c)
          rows.push({ matCode, productName, channel, url, sortOrder: rows.length })
        }
      }
    }
  }

  let skippedCount = 0
  for (const c of urlCols) skippedCount += nonUrlByCol.get(c) ?? 0
  return {
    rows,
    stats: { supportedCount: rows.filter((r) => isSupportedUrl(r.url)).length, skippedCount, dupCount },
  }
}

/** 업로드 파일 → 확인 대상 (비밀번호 1111 보호 파일 자동 복호화). */
export async function parseSoldoutSource(input: File | ArrayBuffer): Promise<SoldoutParseResult> {
  return parseSoldoutSourceBuffer(await decryptWorkbookBuffer(input))
}
