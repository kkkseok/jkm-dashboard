/**
 * parseSoldoutSourceBuffer — 목록 엑셀(B열 시작, 헤더 위에 "불가" 표기 행)을 헤더 이름으로 읽는다.
 */

import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { parseSoldoutSourceBuffer } from '../parse'

type Cell = string | number | null

/** aoa 를 B1 부터 깔아 평문 xlsx 버퍼로 만든다(!ref 도 B1 부터 — 실제 파일과 같은 조건). */
function toBuffer(aoa: Cell[][]): ArrayBuffer {
  const ws: XLSX.WorkSheet = {}
  XLSX.utils.sheet_add_aoa(ws, aoa, { origin: 'B1' })
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 1 }, e: XLSX.utils.decode_range(ws['!ref'] ?? 'B1').e })
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

const GS = (n: number) => `https://with.gsshop.com/prd/prd.gs?prdid=${n}`
const LOTTEON = (n: number) => `https://www.lotteon.com/p/product/LO${n}`
const COUPANG = (n: number) => `https://www.coupang.com/vp/products/${n}`

describe('parseSoldoutSourceBuffer', () => {
  const buf = toBuffer([
    [null, null, null, null, null, null, '불가'],
    ['자재코드', '상품명', '제일제당\n준수 판매가', '쿠팡링크', 'GSshop\n(18%)', '롯데온\n(13%)', '토스\n(7%)'],
    [221708, '사골곰탕 x24', 19900, COUPANG(1), GS(1), LOTTEON(1), '853987767'],
    [214643, '사골곰탕 x18', 25900, COUPANG(2), `${GS(2)}\n${GS(3)}`, `${LOTTEON(2)}\n'${LOTTEON(3)}`, '42682817'],
    [null, null, null, null, null, null, null],
    [214339, '쌀밥 x24', 30000, '   ', GS(1), '준비중', null],
  ])
  const r = parseSoldoutSourceBuffer(buf)

  it('주소가 있는 열만 채널로 읽고, 채널명은 헤더 첫 줄을 쓴다', () => {
    expect([...new Set(r.rows.map((x) => x.channel))]).toEqual(['쿠팡링크', 'GSshop', '롯데온'])
  })

  it('셀 하나의 여러 주소를 각각 읽고 앞의 따옴표를 뗀다', () => {
    expect(r.rows.filter((x) => x.matCode === '214643').map((x) => x.url)).toEqual([
      COUPANG(2),
      GS(2),
      GS(3),
      LOTTEON(2),
      LOTTEON(3),
    ])
  })

  it('엑셀 순서대로 번호를 매기고 자재코드·상품명을 붙인다', () => {
    expect(r.rows[0]).toEqual({ matCode: '221708', productName: '사골곰탕 x24', channel: '쿠팡링크', url: COUPANG(1), sortOrder: 0 })
    expect(r.rows.map((x) => x.sortOrder)).toEqual(r.rows.map((_, i) => i))
  })

  it('건수: 확인 대상 채널·주소가 아닌 값(채널 열만)·중복 주소', () => {
    // 전체 8건(쿠팡 2 + GS 3 + 롯데온 3), 그중 판독 가능한 채널은 GS·롯데온
    expect(r.rows).toHaveLength(8)
    expect(r.stats).toEqual({ supportedCount: 6, skippedCount: 1, dupCount: 1 }) // '준비중' / 다시 나온 GS(1)
  })

  it('헤더가 없으면 막는다', () => {
    expect(() => parseSoldoutSourceBuffer(toBuffer([['코드', '이름'], [1, GS(1)]]))).toThrow('헤더를 찾지 못했습니다')
  })
})
