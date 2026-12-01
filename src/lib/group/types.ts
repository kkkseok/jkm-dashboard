/**
 * 그룹 매핑 소스 파싱 결과 타입.
 *
 * 파싱은 클라이언트(브라우저)에서 수행하고, 이 POJO 들을 Server Action 으로 청크 전송한다
 * (minus / products import 와 동일 — Vercel 함수 타임아웃 회피).
 * DB 컬럼명(snake_case)은 Server Action / Drizzle 에서 매핑하므로 여기선 camelCase.
 */

/** group_market_map 한 행 (마켓코드 단위로 펼친 것). */
export type MarketMapInput = {
  marketCode: string
  sabangnetCode: string
  /** 자체코드. 등록예정/특수 행은 비어있을 수 있어 null 허용. 복합이면 "★…". */
  selfCode: string | null
  productName: string
  isComposite: boolean
  /** 구성 수량(마스터 "구성" 컬럼). 빈 값이면 null. */
  quantity: number | null
}

/** group_bundle_item 한 행 (묶음 내품). 키는 SKU 유일한 사방넷코드(D). */
export type BundleItemInput = {
  bundleSabangnetCode: string
  seq: number
  componentSelfCode: string
  quantity: number
}

/** group_erp_code 한 행 (공통 ERP 코드표). 키 = erpCode. 자체코드 미기입 상품(밸루어)은 selfCode null. */
export type ErpCodeInput = {
  selfCode: string | null
  erpCode: string
  erpName: string
}

/**
 * 상품 마스터에서 헤더 이름으로 자동 탐지한 레이아웃 (parse.ts detectMasterLayout).
 * 업로드 미리보기에 그대로 보여줘 사용자가 인식 결과를 확인할 수 있게 한다.
 * 행 번호는 Excel 기준(1-based), 컬럼은 letter.
 */
export type ProductMasterLayout = {
  /** 헤더(채널명) 행. */
  headerRow: number
  cols: {
    sabangnetCode: string
    productName: string
    selfCode: string
    type: string
    quantity: string
    /** 묶음 수식이 든 최신 월 매입가 컬럼. */
    bundleFormula: string
  }
  /** 묶음 수식 컬럼의 헤더 원문 (예: "10월 매입가 (vat+)"). */
  bundleFormulaLabel: string
  /** 채널 마켓코드 범위 (포함). */
  channelRange: { first: string; last: string }
  /** 채널 범위 안의 헤더(채널명) 원문 — 빈 헤더 제외, 중복 제거. */
  channelNames: string[]
}

export type ProductMasterParseResult = {
  layout: ProductMasterLayout
  marketRows: MarketMapInput[]
  bundleRows: BundleItemInput[]
  stats: {
    /** 적재 대상 마켓코드 행 수. */
    marketCount: number
    /** 마켓코드 중복으로 스킵된 수(첫 등장 채택). */
    dupMarketCount: number
    /** 분해된 묶음 수. */
    bundleCount: number
    /** 묶음 내품 행 총수. */
    bundleItemCount: number
    /** 매입가 수식이 표준 형태가 아니라 분해 못한 묶음 수. */
    bundleFormulaFailCount: number
  }
  /** 사용자에게 보여줄 경고(중복/실패 샘플 등). */
  warnings: string[]
}

/** 밸루어 마스터에서 헤더 이름으로 탐지한 레이아웃 (parse-velour.ts). 행 1-based, 컬럼 letter. */
export type VelourMasterLayout = {
  headerRow: number
  cols: {
    sabangnetCode: string
    erpCode: string
    productName: string
    quantity: string
    bundleFormula: string
  }
  /** 채널로 인식한 컬럼 letter (왼쪽 범위 + 오른쪽 `(NN%)` 컬럼). */
  channelCols: string[]
  channelNames: string[]
}

/**
 * 밸루어 마스터 파싱 결과 — 마켓맵·묶음만 만든다(ERP 코드표는 공통 파일 product_info).
 * 자체코드가 없어 ERP 코드를 selfCode 자리에 쓴다(단품 selfCode = 내품 componentSelfCode = ERP 코드).
 * 그룹 생성 시 공통 ERP 코드표를 **ERP 코드로** 찾는다(brands.ts erpLookup). 묶음 마켓맵 selfCode 는
 * CJ 표기를 따라 `★{ERP}_{ERP}…`.
 */
export type VelourMasterParseResult = {
  layout: VelourMasterLayout
  marketRows: MarketMapInput[]
  bundleRows: BundleItemInput[]
  /** 그룹 생성에 필요한 ERP 코드(단품 + 묶음 내품, 고유) — 업로드 미리보기에서 ERP 코드표 등록 여부 확인용. */
  erpCodes: string[]
  stats: {
    /** 사방넷코드가 있는 상품 행 수. */
    productCount: number
    marketCount: number
    dupMarketCount: number
    /** Erpia 코드가 비었거나 코드 형식이 아니라 건너뛴 행 수(2611 기준 전부 단종). */
    noErpCount: number
    bundleCount: number
    bundleItemCount: number
    /** 수식 해석 실패 / 내품 ERP 없음 / 상품명 수량 개수 불일치로 분해 못한 묶음 수. */
    bundleFailCount: number
    /** 상품명에 수량 표기가 없어 내품을 각 1개로 본 묶음 수(예: `3종(샴푸+트리트먼트+바디워시)`). */
    bundleQtyDefaultCount: number
  }
  warnings: string[]
}

/** 상품 마스터가 쓰는 코드가 공통 ERP 코드표에 등록돼 있는지 (업로드 미리보기용, actions.checkErpCoverage). */
export type ErpCoverage = {
  /** 확인한 코드 수(고유). */
  checked: number
  /** ERP 코드표에 없는 코드 수 — 그룹 생성 시 "ERP 코드 없음" 미매핑이 된다. */
  missing: number
  missingSample: string[]
}

export type ProductInfoParseResult = {
  erpRows: ErpCodeInput[]
  stats: {
    erpCount: number
    /** 자체코드가 기입된 행 수 (나머지는 자체코드 미기입 — 밸루어 등, ERP 코드로만 찾는다). */
    selfCodeCount: number
    /** 같은 자체코드가 여러 ERP 코드에 붙은 수 — 자체코드 조회는 첫 행을 쓴다. */
    dupSelfCount: number
    /** ERP 코드 중복으로 스킵된 수(첫 등장 채택). */
    dupErpCount: number
  }
  warnings: string[]
}
