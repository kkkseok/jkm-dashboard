/**
 * proxy — 서울 중계 허용 주소. 임의 주소 중계(오픈 프록시)가 되지 않게 좁게 둔다.
 */

import { describe, expect, it } from 'vitest'
import { PROXY_PAGE_ALLOWED } from '../proxy'

describe('PROXY_PAGE_ALLOWED', () => {
  it.each([
    'https://www.gsshop.com/prd/prd.gs?prdid=1137828345',
    'https://www.gsshop.com/prd/prdDesc.gs?prdid=1',
    'https://www.shoppingntmall.com/display/goods/28690133',
    'https://www.skstoa.com/display/goods/71731530',
    'https://www.shinsegaetvshopping.com/display/detail/1008323448',
    'https://www.lotteon.com/p/product/LO2788065637',
    'https://www.lotteon.com/p/product/LO2788065637?sitmNo=1',
    'https://www.wapleshop.com/product/preview/733253.hm',
    'https://www.kshop.co.kr/display/product/12991687',
  ])('허용: %s', (url) => expect(PROXY_PAGE_ALLOWED.test(url)).toBe(true))

  it.each([
    'http://www.skstoa.com/display/goods/71731530', // https 만
    'https://www.skstoa.com/display/goods/71731530/../../admin',
    'https://www.lotteon.com.evil.com/p/product/LO1',
    'https://www.lotteon.com/p/product/LO1@evil.com',
    'https://www.shoppingntmall.com/mypage',
    'https://www.kshop.co.kr/display/api/product/productList', // 요청 주소를 직접 넘기는 것은 받지 않는다
    'https://www.kshop.co.kr/display/product/12991687/x',
    'https://www.coupang.com/vp/products/1',
  ])('거절: %s', (url) => expect(PROXY_PAGE_ALLOWED.test(url)).toBe(false))
})
