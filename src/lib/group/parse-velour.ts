/**
 * 밸루어 상품 마스터 파서 (클라이언트사이드) — 2026-12, 브랜드별 마스터.
 *
 * `밸루어_product_master_*.xlsx` 의 `메인리스트` 시트 → group_market_map + group_bundle_item.
 * ERP 상품명은 이 파일이 아니라 **공통 ERP 코드표**(product_info.xlsx → group_erp_code)에서 온다.
 *
 * CJ(`parse.ts`)와 다른 점 — 컬럼 정의·근거는 `mapping.ts` `VELOUR_MASTER`:
 *   - 자체코드가 없다. `Erpia 코드` 를 selfCode 자리에 그대로 쓰고, 그룹 생성 시 공통 ERP 코드표를
 *     ERP 코드로 찾는다(brands.ts erpLookup).
 *   - 묶음 내품은 `매입단가` 수식의 참조 행에서, **수량은 상품명 `x숫자개`** 에서 뽑는다
 *     (사용자 확정 2026-12-01: 파일 수식 수량이 틀린 경우가 많다 — 2611 기준 묶음 20건 중 9건).
 *   - `Erpia 코드` 가 빈 행(2611 기준 전부 단종)은 매핑할 ERP 코드가 없어 적재하지 않고 건수만 보고한다.
 *   - 판매 상태(운영여부: 판매/운영/품절/단종)로는 거르지 않는다 — CJ 와 동일.
 */

import * as XLSX from 'xlsx'
import { colToIdx, decryptWorkbookBuffer } from '@/lib/minus/parse'
import {
  SABANGNET_CODE_RE,
  VELOUR_MASTER as VM,
  VELOUR_NAME_QTY_RE,
  type VelourHeaderKey,
  bundleFormulaRe,
} from './mapping'
import { norm, normHeader, parseIntOrNull, pushSample, splitMarketCodes } from './parse-utils'
import type {
  BundleItemInput,
  MarketMapInput,
  VelourMasterLayout,
  VelourMasterParseResult,
} from './types'

const col = (c: number) => XLSX.utils.encode_col(c)

/** 시트 상단에서 anchor 헤더가 있는 행(0-based)을 찾는다. 없으면 -1. */
function findHeaderRow(ws: XLSX.WorkSheet, anchor: string, scanRows: number, scanCols: number) {
  const ref = XLSX.utils.decode_range(ws['!ref'] ?? 'A1')
  const a = normHeader(anchor)
  for (let r = 0; r <= Math.min(ref.e.r, scanRows - 1); r++) {
    for (let c = 0; c <= Math.min(ref.e.c, scanCols - 1); c++) {
      if (normHeader(ws[XLSX.utils.encode_cell({ r, c })]?.v) === a) return r
    }
  }
  return -1
}

/**
 * 메인리스트 레이아웃 탐지. 필수 헤더를 하나라도 못 찾으면 에러 — 엉뚱한 적재를 막는다.
 */
export function detectVelourLayout(ws: XLSX.WorkSheet): VelourMasterLayout {
  const headerR = findHeaderRow(ws, VM.headers.sabangnetCode, VM.headerScanRows, VM.headerScanCols)
  if (headerR < 0) {
    throw new Error(
      `밸루어 마스터 헤더를 찾을 수 없습니다 — "${VM.mainSheet}" 시트 상단 ${VM.headerScanRows}행 안에 ` +
        `"${VM.headers.sabangnetCode}" 헤더가 없습니다.`,
    )
  }
  const ref = XLSX.utils.decode_range(ws['!ref'] ?? 'A1')
  const maxCol = Math.min(ref.e.c, VM.headerScanCols - 1)
  const raw = (c: number) => ws[XLSX.utils.encode_cell({ r: headerR, c })]?.v
  const label = (c: number) => norm(raw(c)).replace(/\s+/g, ' ')

  const found: Partial<Record<VelourHeaderKey, number>> = {}
  let fmlC = -1
  for (let c = 0; c <= maxCol; c++) {
    const h = normHeader(raw(c))
    if (h === '') continue
    for (const key of Object.keys(VM.headers) as VelourHeaderKey[]) {
      if (found[key] === undefined && h === normHeader(VM.headers[key])) found[key] = c
    }
    if (fmlC < 0 && VM.bundleFormulaHeader.test(h)) fmlC = c
  }
  const missing = (Object.keys(VM.headers) as VelourHeaderKey[])
    .filter((k) => found[k] === undefined)
    .map((k) => `"${VM.headers[k]}"`)
  if (fmlC < 0) missing.push('"매입단가"')
  if (missing.length > 0) {
    throw new Error(
      `밸루어 마스터 ${headerR + 1}행(헤더)에서 ${missing.join(', ')} 헤더를 찾을 수 없습니다. ` +
        '헤더 이름이 바뀌었는지 확인하세요.',
    )
  }
  const idx = found as Record<VelourHeaderKey, number>

  // 채널: 브랜드 다음 ~ 사방넷 코드 직전(헤더 있는 칸) + 오른쪽의 `(NN%)` 헤더 칸.
  const channelIdx: number[] = []
  for (let c = idx.brand + 1; c < idx.sabangnetCode; c++) if (label(c) !== '') channelIdx.push(c)
  for (let c = idx.sabangnetCode + 1; c <= maxCol; c++) {
    if (VM.extraChannelHeader.test(label(c))) channelIdx.push(c)
  }
  if (channelIdx.length === 0) {
    throw new Error(
      `밸루어 마스터 채널 열이 없습니다 — "${VM.headers.brand}"(${col(idx.brand)}) 와 ` +
        `"${VM.headers.sabangnetCode}"(${col(idx.sabangnetCode)}) 사이에 채널 열이 있어야 합니다.`,
    )
  }

  return {
    headerRow: headerR + 1,
    cols: {
      sabangnetCode: col(idx.sabangnetCode),
      erpCode: col(idx.erpCode),
      productName: col(idx.productName),
      quantity: col(idx.quantity),
      bundleFormula: col(fmlC),
    },
    channelCols: channelIdx.map(col),
    channelNames: channelIdx.map(label),
  }
}

export async function parseVelourMaster(
  input: File | ArrayBuffer,
): Promise<VelourMasterParseResult> {
  const buf = await decryptWorkbookBuffer(input)
  const wb = XLSX.read(buf, {
    type: 'array',
    cellDates: true,
    cellFormula: true,
    sheets: [VM.mainSheet],
  })
  const ws = wb.Sheets[VM.mainSheet]
  if (!ws) {
    throw new Error(
      `"${VM.mainSheet}" 시트가 없습니다. 밸루어 상품 마스터 파일이 맞는지 확인하세요.`,
    )
  }

  const warnings: string[] = []
  const layout = detectVelourLayout(ws)
  const L = layout.cols

  const chIdx = layout.channelCols.map(colToIdx)
  const lastColIdx = Math.max(...chIdx, ...Object.values(L).map(colToIdx))
  const fullRange = XLSX.utils.decode_range(ws['!ref'] ?? 'A1')
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: null,
    raw: true,
    range: { s: { r: 0, c: 0 }, e: { r: fullRange.e.r, c: lastColIdx } },
  })

  const codeIdx = colToIdx(L.sabangnetCode)
  const erpIdx = colToIdx(L.erpCode)
  const nameIdx = colToIdx(L.productName)
  const qtyIdx = colToIdx(L.quantity)
  const fmlCol = L.bundleFormula
  const formulaRe = bundleFormulaRe(fmlCol)

  const marketRows: MarketMapInput[] = []
  const bundleRows: BundleItemInput[] = []
  const seenMarket = new Set<string>()
  const seenBundle = new Set<string>()
  /** 그룹 생성에 필요한 ERP 코드(단품 + 묶음 내품) — 미리보기에서 공통 ERP 코드표 등록 여부 확인. */
  const neededErp = new Set<string>()
  let productCount = 0
  let dupMarketCount = 0
  let noErpCount = 0
  let bundleCount = 0
  let bundleFailCount = 0
  let bundleQtyDefaultCount = 0

  /** 엑셀 행 번호(1-based)의 Erpia 코드 — 묶음 수식 참조행 해석용. */
  const erpAtExcelRow = (excelRow: number) => norm(rows[excelRow - 1]?.[erpIdx])

  /** 묶음 → 내품 목록. 실패면 경고를 남기고 null. */
  const resolveBundle = (excelRow: number, name: string) => {
    const tag = `R${excelRow} ${name}`
    const formula = ws[`${fmlCol}${excelRow}`]?.f as string | undefined
    const refs = [...(formula ?? '').matchAll(formulaRe)].map((m) => Number(m[1]))
    if (refs.length === 0) {
      pushSample(warnings, '[묶음 수식 해석 실패] ', `${tag} — 매입단가 수식이 표준 형태가 아님`, 5)
      return null
    }
    const erps = refs.map(erpAtExcelRow)
    const badAt = erps.findIndex((e) => !VM.erpCodeRe.test(e))
    if (badAt >= 0) {
      pushSample(
        warnings,
        '[묶음 내품 ERP 코드 없음] ',
        `${tag} — 수식 참조 ${refs[badAt]}행의 Erpia 코드가 비었거나 묶음/코드 아님`,
        5,
      )
      return null
    }
    // 수량 = 상품명 `x숫자개` (수식의 *N 은 쓰지 않는다 — 사용자 확정).
    const nameQtys = [...name.matchAll(VELOUR_NAME_QTY_RE)].map((m) => Number(m[1]))
    let qtys: number[]
    if (nameQtys.length === refs.length) {
      qtys = nameQtys
    } else if (nameQtys.length === 0) {
      bundleQtyDefaultCount++
      pushSample(warnings, '[묶음 수량 표기 없음 → 각 1개] ', tag, 5)
      qtys = refs.map(() => 1)
    } else {
      pushSample(
        warnings,
        '[묶음 수량 개수 불일치] ',
        `${tag} — 상품명 수량 ${nameQtys.length}개, 수식 내품 ${refs.length}개`,
        5,
      )
      return null
    }
    return erps.map((erp, i) => ({ erp, qty: qtys[i] }))
  }

  for (let ri = layout.headerRow; ri < rows.length; ri++) {
    const row = rows[ri]
    if (!Array.isArray(row)) continue
    const sabangnetCode = norm(row[codeIdx])
    if (!SABANGNET_CODE_RE.test(sabangnetCode)) continue // 헤더/잡행 제외
    const productName = norm(row[nameIdx])
    if (productName === '') continue
    productCount++

    const erp = norm(row[erpIdx])
    const isComposite = erp === VM.compositeLabel
    if (!isComposite && !VM.erpCodeRe.test(erp)) {
      noErpCount++
      pushSample(
        warnings,
        '[Erpia 코드 없음 → 제외] ',
        `R${ri + 1} ${productName}${erp ? ` ("${erp}")` : ''}`,
        5,
      )
      continue
    }
    const quantity = parseIntOrNull(row[qtyIdx])

    let selfCode: string
    if (isComposite) {
      const comps = seenBundle.has(sabangnetCode) ? null : resolveBundle(ri + 1, productName)
      if (comps) {
        seenBundle.add(sabangnetCode)
        bundleCount++
        comps.forEach((c, i) => {
          neededErp.add(c.erp)
          bundleRows.push({
            bundleSabangnetCode: sabangnetCode,
            seq: i + 1,
            componentSelfCode: c.erp,
            quantity: c.qty,
          })
        })
        selfCode = `★${comps.map((c) => c.erp).join('_')}`
      } else {
        if (!seenBundle.has(sabangnetCode)) bundleFailCount++
        // 분해 실패 묶음도 마켓코드는 적재 → 그룹 생성 시 "묶음 구성 정보 없음" 으로 드러난다(CJ 동일).
        selfCode = `★${sabangnetCode}`
      }
    } else {
      selfCode = erp
      neededErp.add(erp)
    }

    for (const ci of chIdx) {
      for (const marketCode of splitMarketCodes(row[ci])) {
        if (seenMarket.has(marketCode)) {
          dupMarketCount++
          pushSample(warnings, '[마켓코드 중복] ', `${marketCode} (사방넷 ${sabangnetCode}) — 첫 등장만 사용`, 5)
          continue
        }
        seenMarket.add(marketCode)
        marketRows.push({ marketCode, sabangnetCode, selfCode, productName, isComposite, quantity })
      }
    }
  }

  return {
    layout,
    marketRows,
    bundleRows,
    erpCodes: [...neededErp],
    stats: {
      productCount,
      marketCount: marketRows.length,
      dupMarketCount,
      noErpCount,
      bundleCount,
      bundleItemCount: bundleRows.length,
      bundleFailCount,
      bundleQtyDefaultCount,
    },
    warnings,
  }
}
