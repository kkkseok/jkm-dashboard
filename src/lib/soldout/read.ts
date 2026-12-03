/**
 * 채널 상품 페이지 HTML → 판매 상태 판독.
 *
 * 원칙(2026-12 기획 v1.1): **판매중 신호가 확인될 때만 판매중**, 품절 신호나 모르는 값은 품절,
 * 신호 자체를 못 찾으면 null(= 확인 실패: 차단 페이지·구조 변경 등). 품절 예시를 못 본 채널도
 * 품절을 놓치지 않게 하려는 것으로, 틀리면 과하게 잡히는 쪽이다.
 * 신호는 2026-12-03 1차 18곳 564개 페이지 전수 수집에서 확인한 값이다.
 */

export type SaleStatus = 'on_sale' | 'soldout'
export type Reading = { status: SaleStatus; evidence: string }
type Reader = (html: string) => Reading | null

const onSale = (evidence: string): Reading => ({ status: 'on_sale', evidence })
const soldout = (evidence: string): Reading => ({ status: 'soldout', evidence })

/** `name = 'v'` / `"name":"v"` / `name : "v"` 형태의 값 하나. 없으면 null. */
const value = (html: string, re: RegExp): string | null => html.match(re)?.[1] ?? null

/** 웹 표준 재고 표기(schema.org availability). 구매 가능한 값만 판매중. */
const ON_SALE_AVAILABILITY = new Set(['InStock', 'LimitedAvailability', 'OnlineOnly'])
const readAvailability: Reader = (html) => {
  const v = value(html, /availability"?\s*[:=]\s*"(?:https?:\/\/schema\.org\/)?(\w+)"/)
  if (v === null) return null
  return ON_SALE_AVAILABILITY.has(v) ? onSale(`availability=${v}`) : soldout(`availability=${v}`)
}

/** 판매중 값이 정해진 단일 필드 판독. */
const field =
  (name: string, re: RegExp, onSaleValue: string): Reader =>
  (html) => {
    const v = value(html, re)
    if (v === null) return null
    return v === onSaleValue ? onSale(`${name}=${v}`) : soldout(`${name}=${v}`)
  }

/** 상품 대신 "판매하지 않는 상품" 안내가 나오는 페이지. */
const NOT_SOLD = '판매하지 않는 상품'
const notSoldPage: Reader = (html) => (html.includes(NOT_SOLD) ? soldout(NOT_SOLD) : null)

/** 상품 대신 알림창(popupMsg)만 띄우고 메인으로 보내는 페이지. 문구가 \uXXXX 로 들어 있다. */
const popupPage: Reader = (html) => {
  const raw = value(html, /popupMsg\s*=\s*"((?:[^"\\]|\\.)+)"/)
  if (raw === null) return null
  let msg: string
  try {
    msg = JSON.parse(`"${raw}"`) as string
  } catch {
    return null
  }
  return msg.includes(NOT_SOLD) ? soldout(NOT_SOLD) : null
}

/** 앞에서부터 처음으로 판독되는 결과. */
const firstOf =
  (...readers: Reader[]): Reader =>
  (html) => {
    for (const r of readers) {
      const res = r(html)
      if (res) return res
    }
    return null
  }

/** 코오롱(고도몰): 재고 관리 안 함(n)이면 판매중, 관리하면 재고 수량 > 0 일 때만 판매중. */
const readGodomallStock: Reader = (html) => {
  const fl = value(html, /'setStockFl'\s*:\s*'(\w)'/)
  if (fl === null) return null
  if (fl !== 'y') return onSale(`setStockFl=${fl}`)
  const cnt = value(html, /'setStockCnt'\s*:\s*'(\d+)'/)
  if (cnt === null) return null
  return Number(cnt) > 0 ? onSale(`setStockCnt=${cnt}`) : soldout(`setStockCnt=${cnt}`)
}

/** 도메인(끝부분 일치) → 판독 함수. 여기 없는 채널은 아직 확인 대상이 아니다(2·3차). */
const READERS: [domain: string, read: Reader][] = [
  // GS: 없는 상품은 상품 대신 "서비스안내" 페이지
  ['gsshop.com', firstOf(readAvailability, (h) => (/<title>\s*서비스안내/.test(h) ? soldout('서비스안내 페이지') : null))],
  ['lotteimall.com', firstOf(readAvailability, notSoldPage)],
  ['hmall.com', field('sellGbcd', /"sellGbcd":"(\w+)"/, '00')],
  ['shoppingntmall.com', firstOf(field('soldOut', /soldOut\s*=\s*'(\w)'/, 'N'), popupPage)],
  ['w-shopping.co.kr', firstOf(readAvailability, popupPage)],
  // 신세계TV 는 2차로 미룸: 데이터센터 IP(Actions·Vercel 서울 모두 417)를 막아 배치가 못 받는다(2026-12-03 실측).
  // 받을 방법이 생기면 ['shinsegaetvshopping.com', readAvailability] 한 줄이면 된다(OutOfStock = 판매 준비중).
  ['skstoa.com', field('soldoutYn', /soldoutYn":\s*"(\w+)"/, '0')],
  ['lotteon.com', readAvailability],
  ['dongwonmall.com', field('soldOut', /soldOut\s*=\s*'(\w)'/, 'N')],
  ['cashwalk.com', readAvailability],
  ['wapleshop.com', field('saleStatus', /"saleStatus":"(\w+)"/, 'SALE')],
  ['wstore.co.kr', readGodomallStock],
  ['nonghyupmall.com', field('ofstkYn', /ofstkYn\s*:\s*"(\w)"/, 'N')],
]

const readerFor = (url: string): Reader | null => {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
  return READERS.find(([d]) => host === d || host.endsWith(`.${d}`))?.[1] ?? null
}

/** 판독 함수가 있는(확인 대상) 채널의 URL 인지. */
export const isSupportedUrl = (url: string): boolean => readerFor(url) !== null

/** 판매 상태. 판독 신호를 못 찾았거나 지원하지 않는 URL 이면 null(확인 실패). */
export const readSaleStatus = (url: string, html: string): Reading | null => readerFor(url)?.(html) ?? null
