/**
 * parseVelourMaster — 밸루어 상품 마스터 파서 (2026-12, 브랜드별 마스터).
 *
 * 핵심 규칙(사용자 확정 2026-12-01):
 *   - 묶음 내품 = 매입단가 수식 참조 행의 Erpia 코드, **수량 = 상품명 `x숫자개`** (수식 *N 무시 —
 *     2611 파일은 묶음 20건 중 9건이 수식 수량 오류). 상품명에 수량 표기가 없으면 각 1개.
 *   - Erpia 코드가 빈 행(단종)은 적재 제외 + 건수 보고. 판매 상태로는 거르지 않는다.
 *   - 채널 = 브랜드 ~ 사방넷 코드 사이(헤더 있는 칸) + 오른쪽 `(NN%)` 헤더 칸(카카오스토어).
 *   - 채널 셀 괄호 메모 무시, 줄바꿈/공백으로 이은 코드는 각각.
 *   - ERP 상품명은 공통 ERP 코드표(product_info)에서 — 이 파서는 대조용 ERP 코드 목록만 낸다.
 *
 * 인메모리 평문 xlsx 로 검증한다 (decryptWorkbookBuffer 는 CFB 가 아니면 통과).
 */

import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { colToIdx } from '@/lib/minus/parse'
import { parseVelourMaster } from '../parse-velour'

type Cell = string | number | null

/** 픽스처 메인리스트 컬럼. E 는 헤더 없는 칸(채널 아님), L 은 계산 칸, M 은 오른쪽 채널. */
const COLS = {
  brand: 'B',
  ch1: 'C',
  ch2: 'D',
  noHeader: 'E',
  sabangnet: 'F',
  erp: 'G',
  status: 'H',
  name: 'I',
  price: 'J',
  qty: 'K',
  fee: 'L',
  kakao: 'M',
} as const
const WIDTH = colToIdx('M') + 1

function row(values: Partial<Record<keyof typeof COLS, Cell>>): Cell[] {
  const r: Cell[] = new Array(WIDTH).fill(null)
  for (const [k, v] of Object.entries(values)) r[colToIdx(COLS[k as keyof typeof COLS])] = v
  return r
}

type Opts = { headerOverride?: Partial<Record<keyof typeof COLS, Cell>>; mainSheetName?: string }

function buildBuffer(opts: Opts = {}): ArrayBuffer {
  const aoa: Cell[][] = [
    row({ ch1: '노출' }), // 상단 잡행 4개
    row({}),
    row({ brand: '제안여부' }),
    row({}),
    row({
      brand: '브랜드',
      ch1: '지마켓 jkman4 (11%)',
      ch2: '옥션 jkman4 (11%)',
      sabangnet: '사방넷 코드',
      erp: 'Erpia 코드',
      status: '운영여부',
      name: '상품명',
      price: '매입단가 (vat+)',
      qty: '구성',
      fee: '수수료',
      kakao: '카카오스토어 (12%)',
      ...opts.headerOverride,
    }), // Excel 5행
    // 6: 단품A — 숫자 ERP 코드, 괄호 메모, 헤더 없는 칸 값은 무시, 오른쪽 채널 포함
    row({ brand: '나드', ch1: 'GA1', ch2: 'OA1 (999)', noHeader: 'XX1', sabangnet: '1001', erp: 111, status: '판매', name: '샴푸 x2개', qty: 2, kakao: 'KA1' }),
    // 7: 단품B — 줄바꿈 코드 2개, 상태 텍스트 제외, 품절이어도 적재
    row({ brand: '나드', ch1: 'GB1\r\nGB2', ch2: '등록안함', sabangnet: '1002', erp: '222', status: '품절', name: '트리트먼트 x2개', qty: 2 }),
    // 8: 묶음 — 수식은 *2,*2 지만 상품명 x3, x1 이 기준
    row({ brand: '나드', ch1: 'GC1', sabangnet: '2001', erp: '복합', status: '운영', name: '샴푸 x3개+트리트먼트 x1개', qty: 1 }),
    // 9: 묶음 — 상품명에 수량 없음 → 각 1개
    row({ brand: '나드', ch1: 'GC2', sabangnet: '2002', erp: '복합', name: '2종(샴푸+트리트먼트)', qty: 1 }),
    // 10: 묶음 — 상품명 수량 3개 vs 수식 내품 2개 → 실패
    row({ brand: '나드', ch1: 'GC3', sabangnet: '2003', erp: '복합', name: '샴푸 x2개+트리트먼트 x2개+바디 x1개', qty: 1 }),
    // 11: 단종 — Erpia 코드 빈칸 → 제외
    row({ brand: '부케가르니', ch1: 'GD1', sabangnet: '1003', erp: null, status: '단종', name: '치약 x6개', qty: 6 }),
    // 12: 묶음 — 내품(11행)의 ERP 코드가 비어 실패
    row({ brand: '나드', ch1: 'GC4', sabangnet: '2004', erp: '복합', name: '샴푸 x1개+치약 x1개', qty: 1 }),
    // 13: 단품 — 마켓코드 GA1 중복(첫 등장 채택), ERP 333 은 정책리스트에 없음
    row({ brand: '나드', ch1: 'GA1', ch2: 'OE1', sabangnet: '1004', erp: '333', name: '바디 x1개', qty: 1 }),
  ]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  const formulas: Record<number, string> = {
    8: '(J6*2)+(J7*2)',
    9: 'J6+J7',
    10: '(J6*1)+(J7*1)',
    12: '(J6)+(J11)',
  }
  for (const [r, f] of Object.entries(formulas)) ws[`${COLS.price}${r}`] = { t: 'n', v: 0, f }

  const wb = XLSX.utils.book_new()
  // 실제 파일처럼 다른 시트가 앞뒤로 있어도 이름으로 메인리스트를 찾는다.
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'Sheet1')
  XLSX.utils.book_append_sheet(wb, ws, opts.mainSheetName ?? '메인리스트')
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

describe('parseVelourMaster', () => {
  it('헤더 이름으로 레이아웃·채널(오른쪽 % 칸 포함)을 탐지한다', async () => {
    const { layout } = await parseVelourMaster(buildBuffer())
    expect(layout.headerRow).toBe(5)
    expect(layout.cols).toEqual({
      sabangnetCode: 'F',
      erpCode: 'G',
      productName: 'I',
      quantity: 'K',
      bundleFormula: 'J',
    })
    expect(layout.channelCols).toEqual(['C', 'D', 'M']) // E(헤더 없음)·L(수수료) 제외
    expect(layout.channelNames).toEqual(['지마켓 jkman4 (11%)', '옥션 jkman4 (11%)', '카카오스토어 (12%)'])
  })

  it('단품은 ERP 코드를 자체코드로 적재하고, 셀 분리·괄호 무시·중복 규칙을 지킨다', async () => {
    const res = await parseVelourMaster(buildBuffer())
    const byCode = new Map(res.marketRows.map((r) => [r.marketCode, r]))
    expect([...byCode.keys()]).toEqual(['GA1', 'OA1', 'KA1', 'GB1', 'GB2', 'GC1', 'GC2', 'GC3', 'GC4', 'OE1'])
    expect(byCode.get('GA1')).toEqual({
      marketCode: 'GA1',
      sabangnetCode: '1001', // 13행 중복은 첫 등장 채택
      selfCode: '111',
      productName: '샴푸 x2개',
      isComposite: false,
      quantity: 2,
    })
    expect(byCode.has('XX1')).toBe(false) // 헤더 없는 칸
    expect(byCode.has('GD1')).toBe(false) // Erpia 코드 빈 단종 행
    expect(res.stats.dupMarketCount).toBe(1)
  })

  it('묶음 수량은 수식이 아니라 상품명 x숫자개 를 따른다', async () => {
    const res = await parseVelourMaster(buildBuffer())
    expect(res.bundleRows.filter((b) => b.bundleSabangnetCode === '2001')).toEqual([
      { bundleSabangnetCode: '2001', seq: 1, componentSelfCode: '111', quantity: 3 },
      { bundleSabangnetCode: '2001', seq: 2, componentSelfCode: '222', quantity: 1 },
    ])
    expect(res.marketRows.find((r) => r.marketCode === 'GC1')).toMatchObject({
      selfCode: '★111_222',
      isComposite: true,
    })
  })

  it('상품명에 수량 표기가 없으면 내품을 각 1개로 보고 경고한다', async () => {
    const res = await parseVelourMaster(buildBuffer())
    expect(res.bundleRows.filter((b) => b.bundleSabangnetCode === '2002').map((b) => b.quantity)).toEqual([1, 1])
    expect(res.stats.bundleQtyDefaultCount).toBe(1)
    expect(res.warnings.some((w) => w.startsWith('[묶음 수량 표기 없음 → 각 1개] '))).toBe(true)
  })

  it('수량 개수 불일치·내품 ERP 없음 묶음은 분해하지 않되 마켓코드는 남긴다', async () => {
    const res = await parseVelourMaster(buildBuffer())
    expect(res.bundleRows.some((b) => ['2003', '2004'].includes(b.bundleSabangnetCode))).toBe(false)
    expect(res.marketRows.find((r) => r.marketCode === 'GC3')?.selfCode).toBe('★2003')
    expect(res.stats.bundleFailCount).toBe(2)
    expect(res.warnings.some((w) => w.startsWith('[묶음 수량 개수 불일치] '))).toBe(true)
    expect(res.warnings.some((w) => w.startsWith('[묶음 내품 ERP 코드 없음] '))).toBe(true)
  })

  it('공통 ERP 코드표 대조용으로 필요한 ERP 코드(단품+내품, 고유)를 돌려준다', async () => {
    const res = await parseVelourMaster(buildBuffer())
    // 실패 묶음(2003/2004)의 내품은 적재되지 않으므로 대조 대상도 아니다.
    expect(res.erpCodes).toEqual(['111', '222', '333'])
  })

  it('집계가 맞다', async () => {
    const { stats } = await parseVelourMaster(buildBuffer())
    expect(stats).toEqual({
      productCount: 8,
      marketCount: 10,
      dupMarketCount: 1,
      noErpCount: 1,
      bundleCount: 2,
      bundleItemCount: 4,
      bundleFailCount: 2,
      bundleQtyDefaultCount: 1,
    })
  })

  it('필수 헤더가 없으면 어떤 헤더인지 알려주며 차단한다', async () => {
    await expect(
      parseVelourMaster(buildBuffer({ headerOverride: { erp: 'ERP', price: '단가' } })),
    ).rejects.toThrow('"Erpia 코드", "매입단가" 헤더를 찾을 수 없습니다')
  })

  it('메인리스트 시트가 없으면(다른 브랜드 파일 등) 차단한다', async () => {
    await expect(parseVelourMaster(buildBuffer({ mainSheetName: 'CJ제일제당' }))).rejects.toThrow(
      '"메인리스트" 시트가 없습니다',
    )
  })
})
