import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * 그룹 업로드 전용 매핑 테이블 (2026-06, group 모듈).
 *
 * 기존 product_master / minus / products 기능과 **완전히 분리**된 테이블이다.
 * 상품 마스터 원본(product_master.xlsx) + ERP 코드표(product_info.xlsx)를 업로드할 때마다
 * 이 3개 테이블을 통째로 갱신한다.
 *
 * 매핑 체인 (no_mapping → group_upload):
 *   마켓코드(H)
 *     → group_market_map (marketCode) → brand / selfCode / 수량 / 단품·복합
 *         · 단품: selfCode → group_erp_code → ERPia 상품코드/상품명
 *         · 복합: 사방넷코드 → group_bundle_item → 내품 selfCode·수량 → 각 group_erp_code
 *     selfCode 로 group_erp_code 를 찾는 키는 브랜드마다 다르다(CJ=자체코드, 밸루어=ERP 코드).
 *
 * 소스 컬럼 출처는 docs/common/product_master.xlsx, product_info.xlsx 기준.
 *
 * **brand** (2026-12, 브랜드별 상품 마스터): 상품 마스터에서 나오는 두 테이블
 * (group_market_map / group_bundle_item)은 `src/lib/group/brands` 의 키(`cj` / `velour`)를 갖는다.
 * 브랜드마다 마스터 양식·파서가 달라 적재는 브랜드 단위로 "그 브랜드만 비우고 새로" 한다.
 * 기존 행은 마이그레이션 0013 에서 전부 `cj` 로 채웠다. ERP 코드표(group_erp_code)는 공통이라 brand 가 없다.
 *   - 마켓코드는 **전 브랜드 통틀어 유일**(no_mapping 한 파일에 브랜드가 섞여 와서 마켓코드만으로
 *     브랜드가 정해져야 한다). 다른 브랜드와 겹치면 적재가 UNIQUE 에러로 멈춘다.
 *   - 묶음 내품은 브랜드 안에서만 유일 — 조회도 마켓코드 행의 브랜드로 한정한다.
 *   - DB default 없음(0015 에서 제거): brand 를 빠뜨린 INSERT 는 조용히 cj 로 들어가지 않고
 *     NOT NULL 에러로 막힌다. (0013 의 default 'cj' 는 배포 전환용이었다 — cal_amount.company 0011→0012 와 같은 방식.)
 */

/**
 * group_market_map — 마켓코드 → 상품 식별 정보.
 *
 * product_master.xlsx 한 행(사방넷코드)에 채널별 마켓코드(E~AR)가 흩어져 있다.
 * 채널 구분은 그룹 업로드에 불필요하므로, **모든 채널의 마켓코드를 각각 한 행**으로 펼쳐 저장한다.
 * (한 채널이 단가정책별로 마켓코드 여러 개를 가질 수 있어 채널 단위 UNIQUE 는 두지 않는다.)
 *
 *   marketCode  ← E~AR (no_mapping 의 H 와 매칭되는 키)
 *   sabangnetCode ← D
 *   selfCode    ← BA (자체코드. 복합이면 "★A_B_…" 형식)
 *   productName ← AS (한글 원본 상품명)
 *   isComposite ← BD ("단품"=false / "복합"=true)
 *   quantity    ← BH (구성 수량. 복합은 1 고정 — 내품별 수량은 group_bundle_item)
 */
export const groupMarketMap = pgTable(
  'group_market_map',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    brand: text('brand').notNull(),
    marketCode: text('market_code').notNull(),
    sabangnetCode: text('sabangnet_code').notNull(),
    selfCode: text('self_code'),
    productName: text('product_name').notNull(),
    isComposite: boolean('is_composite').notNull(),
    quantity: integer('quantity'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // 마켓코드는 상품 식별의 키 — 전 브랜드 통틀어 유일.
    uniqueIndex('group_market_map_market_code_uniq').on(t.marketCode),
    // selfCode 로 묶음/ERP 역조회 가속.
    index('group_market_map_self_code_idx').on(t.selfCode),
    // 브랜드 단위 비우기(재적재)·현황 집계용.
    index('group_market_map_brand_idx').on(t.brand),
  ],
)

/**
 * group_bundle_item — 복합(묶음) 상품의 내품 구성.
 *
 * 묶음 행의 BG 수식 `(BG{내품행}*{수량}) + …` 에서 추출. ★self_code 분해보다 정확
 * (행 참조라 순서·표기 흔들림 없음, 수량까지 포함).
 *
 * **키 = 사방넷코드(D), 자체코드(★) 아님.** ★A_B_… 는 구성품만 인코딩하고 수량은
 * 인코딩하지 않아, 같은 구성·다른 수량의 SKU(파로x3+루피니x3 / x6+x6 / x12+x12)가
 * 동일한 ★코드를 공유한다. ★코드로 묶음을 역참조하면 첫 변형(x3)으로 수량이 뭉개진다
 * (2026-06-17 버그). 사방넷코드는 SKU(마스터 행)마다 유일하므로 변형별 수량을 보존한다.
 * group_market_map 이 마켓코드별 sabangnet_code 를 들고 있어 마켓코드→사방넷코드→내품 조인이 성립.
 *
 *   bundleSabangnetCode ← 묶음 행의 사방넷코드 D (SKU 유일 키)
 *   seq                 ← 내품 순번(1-based) = group_upload 의 순번
 *   componentSelfCode   ← 내품 자체코드 (BG 수식 참조행의 BA)
 *   quantity            ← 내품 수량 (BG 수식의 ×N)
 */
export const groupBundleItem = pgTable(
  'group_bundle_item',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    brand: text('brand').notNull(),
    bundleSabangnetCode: text('bundle_sabangnet_code').notNull(),
    seq: integer('seq').notNull(),
    componentSelfCode: text('component_self_code').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (t) => [
    uniqueIndex('group_bundle_item_brand_bundle_seq_uniq').on(
      t.brand,
      t.bundleSabangnetCode,
      t.seq,
    ),
    index('group_bundle_item_brand_bundle_idx').on(
      t.brand,
      t.bundleSabangnetCode,
    ),
  ],
)

/**
 * group_erp_code — ERPia 상품코드표 (전 브랜드 **공통**, brand 없음).
 *
 * product_info.xlsx (A 상품코드 / B 상품명 / C 자체코드) 에서 적재. 업로드마다 통째 교체.
 * 그룹 업로드 출력의 F(상품코드)·G(상품명)·B(그룹상품명)·M(자체코드) 원천.
 *
 * 2026-12 (0014): ERP 코드표는 브랜드 공통 파일이라 0013 에서 붙였던 brand 를 다시 뺐다.
 *   - **키 = ERP 코드(erp_code, 유일)**. 자체코드가 없는 상품(밸루어 — ERPia 에 자체코드 미기입)도 적재한다.
 *   - 브랜드마다 찾는 키가 다르다(`src/lib/group/brands` `erpLookup`):
 *       CJ = 자체코드(self_code) / 밸루어 = ERP 코드(erp_code).
 *   - 자체코드는 유일하지 않다 — 같은 자체코드에 (G)/[B2B] 변형 ERP 코드가 붙는다(파일 기준 292건).
 *     자체코드 조회는 파일 순서상 첫 행(id 최소)을 쓴다(예전 "첫 등장만 반영"과 같은 결과).
 */
export const groupErpCode = pgTable(
  'group_erp_code',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    selfCode: text('self_code'),
    erpCode: text('erp_code').notNull(),
    erpName: text('erp_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('group_erp_code_erp_code_uniq').on(t.erpCode),
    index('group_erp_code_self_code_idx').on(t.selfCode),
  ],
)

/**
 * group_upload_stage — 그룹 매핑 소스 업로드 임시 보관 (2026-12 점검 4번).
 *
 * 예전엔 "실제 테이블을 먼저 비우고 청크로 나눠 넣기"라, 중간에 끊기면(창 닫기·네트워크) 그 브랜드나
 * ERP 코드표가 반쯤 빈 채로 남았다. 이제 청크는 여기에만 쌓고(jsonb 배열 그대로), 마지막에 한 번의
 * 트랜잭션으로 실제 테이블을 바꿔 끼운다(src/lib/group/actions.ts commitGroup*Upload). 끊기면 실제
 * 테이블은 그대로이고 이 표에 남은 찌꺼기는 다음 확정 때 하루 지난 것부터 지운다.
 *
 *   uploadId ← 업로드 한 번마다 클라이언트가 만든 UUID
 *   kind     ← 'market' | 'bundle' | 'erp'
 *   seq      ← 청크 순서(0-based) — 확정 때 파일 순서대로 넣기 위해(ERP 자체코드 조회는 id 최소 행을 쓴다)
 *   rows     ← 그 청크의 행 배열(MarketMapInput / BundleItemInput / ErpCodeInput)
 */
export const groupUploadStage = pgTable(
  'group_upload_stage',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uploadId: text('upload_id').notNull(),
    kind: text('kind').notNull(),
    seq: integer('seq').notNull(),
    rows: jsonb('rows').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('group_upload_stage_upload_kind_seq_uniq').on(t.uploadId, t.kind, t.seq),
    index('group_upload_stage_created_at_idx').on(t.createdAt),
  ],
)

export type GroupMarketMap = typeof groupMarketMap.$inferSelect
export type NewGroupMarketMap = typeof groupMarketMap.$inferInsert
export type GroupBundleItem = typeof groupBundleItem.$inferSelect
export type NewGroupBundleItem = typeof groupBundleItem.$inferInsert
export type GroupErpCode = typeof groupErpCode.$inferSelect
export type NewGroupErpCode = typeof groupErpCode.$inferInsert
