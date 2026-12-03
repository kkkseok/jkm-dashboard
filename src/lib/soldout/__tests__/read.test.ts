/**
 * read — 채널 페이지 판매 상태 판독 테스트.
 * fixture 문자열은 2026-12-03 수집한 실제 페이지에서 판독에 쓰는 부분만 옮긴 것이다.
 */

import { describe, expect, it } from 'vitest'
import { isSupportedUrl, readSaleStatus, statusRequest } from '../read'

const status = (url: string, html: string) => readSaleStatus(url, html)?.status ?? null

describe('지원 채널', () => {
  it('도메인으로 판단하고 하위 도메인도 포함한다', () => {
    expect(isSupportedUrl('https://with.gsshop.com/prd/prd.gs?prdid=1137828345')).toBe(true)
    expect(isSupportedUrl('https://www.hmall.com/md/pda/itemPtc?slitmCd=1')).toBe(true)
  })
  it('2·3차 채널과 잘못된 주소는 지원하지 않는다', () => {
    expect(isSupportedUrl('https://www.coupang.com/vp/products/1')).toBe(false)
    expect(isSupportedUrl('https://www.shinsegaetvshopping.com/display/detail/1008323448')).toBe(false)
    expect(isSupportedUrl('https://notgsshop.com/x')).toBe(false)
    expect(isSupportedUrl('853987767')).toBe(false)
    expect(readSaleStatus('https://www.coupang.com/vp/products/1', '"availability":"InStock"')).toBeNull()
  })
})

describe('schema.org availability (GS·롯데아이몰·W쇼핑·롯데온·캐시딜)', () => {
  const url = 'https://cashwalk.com/shop/product/262828101'
  it('InStock 이면 판매중', () => {
    expect(status(url, '"availability": "https://schema.org/InStock",')).toBe('on_sale')
    expect(status('https://www.lotteon.com/p/product/LO1', '"availability":"https://schema.org/InStock"')).toBe('on_sale')
  })
  it('OutOfStock 과 모르는 값은 품절', () => {
    expect(readSaleStatus(url, '"availability": "https://schema.org/OutOfStock",')).toEqual({
      status: 'soldout',
      evidence: 'availability=OutOfStock',
    })
    expect(status(url, '"availability": "https://schema.org/Discontinued"')).toBe('soldout')
  })
  it('신호가 없으면 확인 실패', () => {
    expect(readSaleStatus(url, '<html><title>Access Denied</title></html>')).toBeNull()
  })
})

describe('채널별 안내 페이지', () => {
  it('GS: 상품 대신 서비스안내 페이지면 품절', () => {
    expect(status('https://with.gsshop.com/prd/prd.gs?prdid=1066689183', '<title>서비스안내 | GS SHOP</title>')).toBe('soldout')
  })
  it('롯데아이몰: 판매하지 않는 상품 안내면 품절', () => {
    expect(
      status('https://www.lotteimall.com/goods/viewGoodsDetail.lotte?goods_no=1', '고객님, 죄송합니다. 아쉽게도 판매하지 않는 상품입니다.'),
    ).toBe('soldout')
  })
  it('W쇼핑: \\u 로 적힌 판매안함 알림창이면 품절, 다른 알림이면 확인 실패', () => {
    const url = 'https://www.w-shopping.co.kr/display/goods/17180170'
    const popup = (msg: string) => `<script>\n    var popupMsg \t= "${msg}";\n    var closeYn\t\t= null;`
    // "현재 판매하지 않는 상품입니다."
    expect(
      status(url, popup('\\uD604\\uC7AC \\uD310\\uB9E4\\uD558\\uC9C0 \\uC54A\\uB294 \\uC0C1\\uD488\\uC785\\uB2C8\\uB2E4.')),
    ).toBe('soldout')
    expect(status(url, popup('\\uB85C\\uADF8\\uC778'))).toBeNull() // "로그인"
  })
})

describe('상태를 별도 요청으로 받는 채널 (2026-12-04 실제 응답에서 옮김)', () => {
  const cj = 'https://display.cjonstyle.com/p/item/2095344179'
  const kt = 'https://www.kshop.co.kr/display/product/12991687'

  it('대부분의 채널은 상품 페이지를 그대로 받는다', () => {
    const url = 'https://with.gsshop.com/prd/prd.gs?prdid=1137828345'
    expect(statusRequest(url)).toEqual({ url })
  })

  it('CJ온스타일: 상품 정보 요청으로 바꾸고, 판매 구분 A + 품절 아님만 판매중', () => {
    expect(statusRequest(cj)).toEqual({
      url: 'https://display.cjonstyle.com/c/rest/item/2095344179/itemInfo.json?channelCode=30002002',
    })
    expect(status(cj, '"slCls":"A","salePrice":21500,"isSoldOut":false,"etvItemStatus":"M"')).toBe('on_sale')
    expect(status(cj, '"slCls":"A","isSoldOut":true')).toBe('soldout')
    expect(status(cj, '"slCls":"D","isSoldOut":false')).toBe('soldout')
    expect(
      status(cj, '{"code":1,"result":{"exceptionMsg":"죄송합니다. 현재 매진된 상품입니다.[01]","exceptionCode":"02"}}'),
    ).toBe('soldout')
    expect(status(cj, '<html>화면 틀만 있는 상품 페이지</html>')).toBeNull()
  })

  it('KT알파: 상품 목록 요청(POST)으로 바꾸고, FOR_SALE 만 판매중', () => {
    expect(statusRequest(kt)).toEqual({
      url: 'https://www.kshop.co.kr/display/api/product/productList',
      json: { prdIds: ['12991687'], clientMediaType: 'EC' },
    })
    expect(status(kt, '"sellable":true,"saleStatus":"FOR_SALE","saleStatusDescription":"바로구매"')).toBe('on_sale')
    expect(status(kt, '"saleStatus":"FOR_SALE_BUT_OFF_AIR"')).toBe('soldout') // 방송 중에만 구매 가능
    expect(status(kt, '"saleStatus":"SOLD_OUT"')).toBe('soldout')
    expect(status(kt, '{"resultCode":"404","resultMessage":"상품정보가 존재하지 않습니다."}')).toBe('soldout')
    expect(status(kt, '"saleStatus":null,"redirectInfo":null')).toBeNull() // 상품 페이지에 들어 있는 빈 값
  })
})

describe('채널별 상태 필드', () => {
  const cases: [string, string, string, string][] = [
    // [채널, URL, 판매중 HTML, 품절 HTML]
    ['현대홈쇼핑', 'https://www.hmall.com/md/pda/itemPtc?slitmCd=1', '"sellGbcd":"00"', '"sellGbcd":"11"'],
    ['쇼핑엔티', 'https://www.shoppingntmall.com/display/goods/1', "soldOut     = 'N';", "soldOut     = 'Y';"],
    ['SK스토아', 'https://www.skstoa.com/display/goods/1', '"soldoutYn": "0"', '"soldoutYn": "1"'],
    ['동원몰', 'https://www.dongwonmall.com/product/detail.do?productId=1', "soldOut = 'N'", "soldOut = 'Y'"],
    ['한미양행', 'https://www.wapleshop.com/product/preview/1.hm', '"saleStatus":"SALE"', '"saleStatus":"STOP"'],
    ['농협몰', 'https://www.nonghyupmall.com/BC14010R/viewDetail.nh?wrsC=1', 'ofstkYn            : "N"', 'ofstkYn            : "Y"'],
  ]
  it.each(cases)('%s: 판매중 값만 판매중, 그 외는 품절, 없으면 확인 실패', (_, url, on, off) => {
    expect(status(url, on)).toBe('on_sale')
    expect(status(url, off)).toBe('soldout')
    expect(status(url, '<html></html>')).toBeNull()
  })

  it('코오롱(고도몰): 재고 관리 안 하면 판매중, 관리하면 재고 0 일 때 품절', () => {
    const url = 'https://www.wstore.co.kr/goods/goods_view.php?goodsNo=1'
    expect(status(url, "'setStockCnt' : '998',\n'setStockFl'\t: 'y',")).toBe('on_sale')
    expect(status(url, "'setStockCnt' : '0',\n'setStockFl'\t: 'y',")).toBe('soldout')
    expect(status(url, "'setStockCnt' : '0',\n'setStockFl'\t: 'n',")).toBe('on_sale')
    expect(status(url, "'setStockFl'\t: 'y',")).toBeNull()
  })
})
