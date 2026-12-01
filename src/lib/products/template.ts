import * as XLSX from 'xlsx'

/**
 * 상품 일괄 등록 양식 (가로 양식: 고정 4열 + 등록된 채널 열 + 예시 2행).
 * 목록·가로 보기·일괄 등록 대화창 세 곳이 같은 양식을 내려받는다(2026-12 점검 9번에서 한 곳으로 모음).
 */

/** 채널이 하나도 없어도 고정 4열 + 채널 1열을 보장. */
export function buildWideTemplateRows(channelOptions: string[]): unknown[][] {
  const channels = channelOptions.length > 0 ? channelOptions : ['GSshop']
  const header = ['사방넷코드', '브랜드명', '상품명', '구분', ...channels]
  // 예시 1행: 첫 두 채널만 채워 가로 양식 쓰는 법을 보여 준다
  const example1: unknown[] = ['SBG-1001', '글리치', '워시팩', '단품']
  for (let i = 0; i < channels.length; i++) {
    example1.push(i === 0 ? 'ABC-001' : i === 1 ? 'ABC-001-CP' : '')
  }
  const example2: unknown[] = ['SBG-1002', '글리치', '세트A', '복합']
  for (let i = 0; i < channels.length; i++) {
    example2.push(i === 1 ? 'ABC-002-CP' : i === 2 ? 'ABC-002-OH' : '')
  }
  return [header, example1, example2]
}

/** 양식 파일을 브라우저에서 내려받게 한다. */
export function downloadProductTemplate(channelOptions: string[]): void {
  const ws = XLSX.utils.aoa_to_sheet(buildWideTemplateRows(channelOptions))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  const d = new Date()
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  XLSX.writeFile(wb, `products_template_${ymd}.xlsx`)
}
