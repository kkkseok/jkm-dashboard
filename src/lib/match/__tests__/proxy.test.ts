/**
 * proxy — 서울 중계 허용 주소. 임의 주소 중계(오픈 프록시)가 되지 않게 좁게 둔다.
 */

import { describe, expect, it } from 'vitest'
import { PROXY_PAGE_ALLOWED } from '../proxy'

describe('PROXY_PAGE_ALLOWED', () => {
  it.each([
    'https://www.gsshop.com/prd/prd.gs?prdid=1137828345',
    'https://www.gsshop.com/prd/prdDesc.gs?prdid=1',
  ])('허용: %s', (url) => expect(PROXY_PAGE_ALLOWED.test(url)).toBe(true))

  it.each([
    'http://www.gsshop.com/prd/prd.gs?prdid=1', // https 만
    'https://www.gsshop.com.evil.com/prd/prd.gs?prdid=1',
    'https://www.skstoa.com/display/goods/71731530', // 품절 확인 이관(2026-12-04)으로 뺀 채널
    'https://www.lotteon.com/p/product/LO2788065637',
    'https://www.coupang.com/vp/products/1',
  ])('거절: %s', (url) => expect(PROXY_PAGE_ALLOWED.test(url)).toBe(false))
})
