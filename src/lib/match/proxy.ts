/**
 * 서울 중계(/api/match/gs-page)가 대신 받아 주는 주소 — 중계 경로와 배치가 같은 목록을 쓴다.
 *
 * 임의 주소 중계(오픈 프록시)를 막으려고 허용 범위를 좁게 둔다.
 *   페이지: GS 상품 페이지·상세 페이지(prdDesc.gs)
 *           + 품절 확인 배치: 해외 IP 를 막는 채널의 상품 페이지(2026-12-03 Actions 실측 —
 *             쇼핑엔티·SK스토아 연결 끊김, 신세계TV 417, 롯데온 403, 한미양행 연결 끊김,
 *             2026-12-04 KT알파 403). 중계는 이 주소를 그대로 받지 않고 soldout/read.ts statusRequest 가
 *             정한 요청을 보낸다 — KT알파는 상품번호만 넣은 고정 형태의 상품 목록 요청(POST).
 *   이미지: 판매사 상세 이미지가 올라가 있는 카페24 호스팅(*.cafe24.com · *.mycafe24.com)의 이미지 파일.
 *           jkman.mycafe24.com 이 해외 IP 에 403 을 준다(2026-11-30 Actions 에서 확인, 국내에서는 200)
 *           → GS 상세 본문을 못 받은 채 고시 표만 판정되던 문제.
 */

export const PROXY_PAGE_ALLOWED =
  /^https:\/\/www\.(?:gsshop\.com\/prd\/(prd|prdDesc)\.gs\?|(?:shoppingntmall\.com\/display\/goods|skstoa\.com\/display\/goods|shinsegaetvshopping\.com\/display\/detail|kshop\.co\.kr\/display\/product)\/\d+(?:[?#]|$)|lotteon\.com\/p\/product\/LO\d+(?:[?#]|$)|wapleshop\.com\/product\/preview\/\d+\.hm(?:[?#]|$))/

export const PROXY_IMAGE_ALLOWED =
  /^https?:\/\/[a-z0-9-]+\.(?:my)?cafe24\.com\/[^?#\s]+\.(?:jpe?g|png|gif|webp)(?:\?[^#\s]*)?$/i
