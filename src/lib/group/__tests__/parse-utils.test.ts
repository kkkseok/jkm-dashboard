/**
 * splitMarketCodes — 채널 셀 → 마켓코드 목록 (2026-12 사용자 확정 규칙).
 *
 * 예전엔 셀 전체를 MARKET_CODE_RE 로 검사해, 한 셀에 코드 2개를 줄바꿈/공백으로 적은 경우
 * 둘 다 탈락했다(261001 CJ 마스터 데이터 행 69칸, 코드 149개). 괄호 안 값은 담당자 메모.
 */

import { describe, expect, it } from 'vitest'
import { splitMarketCodes } from '../parse-utils'

describe('splitMarketCodes', () => {
  it('코드 하나는 그대로', () => {
    expect(splitMarketCodes('LO2512160591')).toEqual(['LO2512160591'])
    expect(splitMarketCodes(2501693578)).toEqual(['2501693578'])
  })

  it('줄바꿈/공백으로 이어 적은 코드는 각각 (회귀: 예전엔 둘 다 탈락)', () => {
    expect(splitMarketCodes('LO2514729941\r\nLO2575819608')).toEqual(['LO2514729941', 'LO2575819608'])
    expect(splitMarketCodes('604744244409739 604708810947126')).toEqual([
      '604744244409739',
      '604708810947126',
    ])
  })

  it('괄호 안 담당자 메모는 무시한다', () => {
    expect(splitMarketCodes('51169321 (5745893)')).toEqual(['51169321'])
    expect(splitMarketCodes('2014030347(2088276329)')).toEqual(['2014030347'])
  })

  it('상태 텍스트·빈 값은 제외한다', () => {
    expect(splitMarketCodes('등록안함')).toEqual([])
    expect(splitMarketCodes('260810-등록요')).toEqual([])
    expect(splitMarketCodes('')).toEqual([])
    expect(splitMarketCodes(null)).toEqual([])
  })
})
