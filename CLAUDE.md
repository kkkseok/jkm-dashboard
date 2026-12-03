# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## 언어 / Language

코드 주석·UI 라벨·커밋 메시지·문서 모두 **한국어**다. 기존 톤을 유지할 것.

화면 문구는 실제 사용 담당자 기준으로 쓴다: 파일명(담당자마다 다름)·엑셀 열 문자·내부 동작 설명을 넣지 않고, 경고와 건수만 남긴다. 화면 문구에 '—'(줄표)를 쓰지 않는다.

## 명령어

패키지 매니저는 **pnpm**.

```bash
pnpm dev                 # next dev (Turbopack). 3000 점유 시 자동으로 3001 등 사용
pnpm build               # next build
pnpm lint                # eslint
pnpm test                # vitest run (전체)
pnpm test:watch          # vitest watch 모드
pnpm test <파일경로>      # 단일 파일
pnpm exec vitest run -t "테스트명"   # 이름으로 단일 테스트
pnpm db:generate         # drizzle-kit generate (마이그레이션 SQL 생성)
pnpm db:migrate          # drizzle-kit migrate (적용)
pnpm db:studio           # drizzle-kit studio
```

- `pnpm tsx scripts/import-cal-amount.ts --company jkm|twowings` — `docs/common/cal_amount.xlsx` → `cal_amount` 일괄 import. `--company` **필수**(생략 시 에러). **append** 라 재실행 시 중복 — 완전 재import 는 먼저 `DELETE FROM cal_amount WHERE company = '<회사>';`(TRUNCATE 는 다른 회사 것까지 지우므로 금지). `DATABASE_URL_UNPOOLED` 사용.
- `pnpm tsx scripts/match/run.ts [--only 자재코드,…] [--full] [--no-judge] [--judge-limit N]` — 이미지 대조 배치(수집·GS 공통 이미지 제외·해시 게이트·`claude -p` 구독 판정). 로컬은 Claude Code 로그인으로 판정, 운영은 `.github/workflows/image-match.yml`(매일 03:00 KST). GS샵은 해외 IP 를 막아 Actions 에선 `/api/match/gs-page`(Vercel 서울, `vercel.json` regions icn1)로 중계한다. 설계 `_workspace/01_design_image_match.md`. 동시 실행은 advisory lock 으로 거절하고, 쌍을 기록하기 직전 `FOR UPDATE` 로 다시 읽어 그사이 담당자가 판정을 바꿨거나 쌍이 지워졌으면 덮어쓰지 않는다. 판정 결과는 **쌍마다 끝나는 즉시 기록**하고 `match_run.to_judge`/`judged` 로 진행 상황을 남긴다(화면 진행 표시의 원천, 중간에 끊겨도 끝난 판정은 남음). 대시보드의 **[지금 판정 실행]** 버튼(`src/lib/match/run-actions.ts`)은 `GITHUB_DISPATCH_TOKEN`(Vercel 환경변수)으로 이 워크플로를 `judge_limit=1000` 으로 수동 실행한다 — 화면에 로그인이 없어 입력은 받지 않고 조건을 서버에서 고정하며, 실행 중이면 거절한다. 예약 실행도 1회 상한 기본값이 1000(사실상 전체)이다 — 2026-11-26 실측으로 484쌍 전체 재판정이 Max 5시간 세션의 35%p 안팎이라 나눠 돌릴 필요가 없다.
- `pnpm tsx scripts/soldout/run.ts [--only 도메인,…] [--dry-run]` — 품절 확인 배치(AI 판정 없음, 4분 안팎). `--dry-run` 은 DB 에 기록하지 않고 결과만 출력(새 채널이 Actions 에서 받아지는지 볼 때 — 워크플로 수동 실행 입력에도 있다), `--only` 로 일부만 확인한 실행은 `soldout_run` 에 남기지 않는다. PowerShell 에서는 `--only 'a.com,b.com'` 처럼 따옴표로 묶는다. CJ온스타일·KT알파는 상품 페이지에 상태가 없어 `read.ts` `statusRequest` 가 정한 별도 요청(CJ=상품 정보 GET, KT=상품 목록 POST)을 보낸다 — 중계도 같은 함수로 요청을 만든다. `soldout_target` 의 주소 중 판독 함수가 있는 채널(`src/lib/soldout/read.ts` `READERS`)만 받아 판매 상태를 기록한다. 운영은 `.github/workflows/soldout-check.yml`(매일 06:00 KST), 해외 IP 를 막는 채널은 `MATCH_GS_PROXY_URL` 이 있을 때 서울 중계(허용 주소 `src/lib/match/proxy.ts`)를 거친다. 도메인끼리는 동시에, 같은 도메인은 간격을 두고 요청한다 — 롯데아이몰은 2초 간격 15건 뒤 403 이라 6초(`INTERVAL_BY_HOST`). 판정 원칙: **판매중 신호가 확인될 때만 판매중**, 그 외 값은 품절, 신호를 못 찾으면 확인 실패. 목록은 화면에서 엑셀로 올리며 **키는 URL**(다시 올려도 같은 주소는 결과 유지, 빠진 주소는 삭제). JKM 전용(회사 컬럼 없음).
- **Windows 테스트 주의:** vitest 기본 워커 풀이 `VirtualAlloc failed` 로 죽는 경우가 있다. 그럴 땐 `pnpm exec vitest run --pool=forks <파일>` 로 실행.
- 테스트는 순수 단위 테스트(node env, DB/UI 의존 없음) — `src/**/__tests__/**/*.test.ts`. `@` alias = `src/`.

## 환경변수 (DB)

Supabase Postgres + Drizzle ORM. `.env.local` 에 **연결 문자열 2개**가 필요하다 (`.env.local.example` 참고):

- `DATABASE_URL` — Transaction Pooler(**6543**). 런타임 전용. prepared statement 미지원이라 `src/db/client.ts` 가 `prepare:false`.
- `DATABASE_URL_UNPOOLED` — Session Pooler(**5432**). drizzle-kit 마이그레이션/스크립트 전용.
- IPv4 환경에서는 Direct(`db.xxx.supabase.co`)에 닿지 못하므로 **둘 다 Pooler 호스트**(`aws-0-...pooler.supabase.com`)를 쓴다.
- **개발과 운영이 같은 Supabase DB 를 쓴다.** 로컬 스크립트·마이그레이션도 곧바로 운영 데이터에 반영되므로 쓰기 작업은 주의.

## 접근 제한 (기본 인증)

`src/proxy.ts`(Next 16 의 middleware 이름, Node 런타임)가 사이트 전체에 HTTP 기본 인증을 건다. 환경변수 `DASHBOARD_USER` / `DASHBOARD_PASSWORD` — 운영에서 둘이 없으면 **503 으로 전부 막고**, 개발에서 없으면 통과. Server Action 도 페이지 경로로 가는 POST 라 같이 보호된다. 예외는 정적 파일과 `/api/match/gs-page`(Actions 배치용 GS 중계, 자체 토큰 확인). 새 공개 경로가 필요하면 `config.matcher` 를 고친다.

## 아키텍처 — 큰 그림

온라인 판매채널 효율 관리 대시보드. Next.js 16 App Router + TS + Tailwind 4 + shadcn/ui, Supabase Postgres + Drizzle, Vercel 배포.

### 클라이언트 사이드 처리 모델 (핵심 결정)
`/minus` 분석은 **엑셀 파일을 서버로 보내지 않는다.** 3개 xlsx 를 브라우저에서 SheetJS(`xlsx`)로 파싱 → `src/lib/minus/pipeline.ts` `enrichMinusData()` 가 조인·계산 → `EnrichedRow[]`. 수천 행 파일을 서버로 올리면 Vercel 함수 타임아웃(10s)에 걸리므로 클라이언트에서 처리한다. DB 데이터(cal_amount, product_master)는 분석 시점에 **Server Action**(`getCalAmountMap`, `getProductMasterMap`)으로 가져와 파이프라인에 주입한다. 비밀번호 보호 xlsx 는 고정 비번 `"1111"` 로 자동 복호화(`officecrypto-tool`).

### Excel 매핑은 한 곳에 집중
모든 Excel column letter(A, Y, AE, BF …)는 **`src/lib/minus/mapping.ts`** 의 `SALES_MAPPING` / `REVENUE_MAPPING` / `PRODUCT_MAPPING` 에만 둔다. 코드 어디서도 letter 를 하드코딩하지 말 것. 헤더는 2행 병합 구조. **조인 키 = 전표번호**(`sales.AF ↔ revenue/product.F` — F 는 `-001/-002…` 접미사를 떼고 base 매칭, `parse.voucherBase`). 주문번호(AE/E)는 라인 단위로 유일하지 않아(한 주문에 상품 여러 개) 첫 상품으로 뭉개지므로, 전표번호로 라인별 매칭한다(2026-06-12). 전표번호 없는 행만 주문번호로 폴백. 입력 3파일:
- `sales_status_basic` — 기본 데이터(K 매출액, L 공급가, R 이익액, Q 물류비 등). 2026-06-18부터 `sales_status_mod_*`(R에 물류비 차감 반영, product BB와 정렬) 사용. 구조(33컬럼/2행 헤더/조인키)는 동일해 코드 변경 불필요.
- `revenue_profit_brand` — 상품코드(Y), 브랜드명(BF)
- `revenue_profit_product` — 상품명(AH), 판매세트 수량(AQ)

### 매출이익 계산은 사용자 정의 비즈니스 룰 (임의 변경 금지)
`src/lib/minus/calc.ts`:
- `computeProfit` — 7개 계산 컬럼(수수료/후정산금/추가후정산금/총마진액/총마진율/최종이익액/최종이익률). 수식은 일반 회계 상식과 달라 보여도 **사용자가 직접 정의한 값**이라 임의로 바꾸지 말 것. **`.claude/skills/profit-calc` 가 수식의 원본 문서**다. 핵심: 총마진액 = `R + 후정산금 + 추가후정산금`(수식에 물류비 Q 항을 별도로 더하지 않음 — 단 2026-06-18 `sales_status_mod_*` 파일부터 R 자체에 물류비가 차감돼 있어 총마진율이 **실질적으로 물류비를 반영**함; **수식은 불변**, product BB와 정렬), 총마진율 분모 = 공급가 L, 추가후정산금 = `cal_amount 단가 × product.AQ`.
- `applyCommissionClearing` — 채널/브랜드별 수수료·후정산금 제거 규칙(브랜드명 `CJ-씨제이제일제당(주)` + 매출구분 토스 / 쇼핑엔티·W쇼핑 단품 등). `computeProfit` 직후 후처리로 적용하며 수식 자체는 건드리지 않는다. 2026-06-24: brand 조인은 성공했으나 브랜드명(BF)만 빈 칸인 **자사상품**(메티스/JKM 제습제 등, 비제일제당)도 제거(규칙 D). `shouldClearCommission` 에 `matched`(=productCode!=null) 인자를 받아, 진짜 조인 실패(상품코드도 없음)만 현행 유지한다.

`src/lib/minus/sales-type.ts` `normalizeSalesType` — 매출구분 자유 텍스트(`A-CJ온스타일(jkman2)`, `[B2B]`, `B-공통엑셀양식(코오롱(W스토어))` 등)를 채널 라벨로 정규화하는 **사용자 정의 매핑 규칙**. 우선순위 = `EXPLICIT_OVERRIDES`(룰 우회) → 룰(대괄호 / `[A-Z]-` prefix / 공통엑셀양식 래퍼 / 일반 괄호) → `POST_NORMALIZE_ALIAS`(표기 통일). 룰로 못 잡는 새 패턴은 원본 그대로 반환하고, 화면에서 발견 시 오버라이드를 추가하는 방식. 매핑 표는 사용자가 확정한 값이라 임의 변경 금지이며 `__tests__/sales-type.test.ts` fixture 로 전건 검증한다.

### DB / 서버 액션
- `src/db/schema/` — `cal_amount`(append-only, productCode UNIQUE 없음 → productCode 별 최신 1건(가장 큰 id)이 winner. 엑셀 업로드는 행을 역순으로 넣어 **엑셀 맨 위 행이 이긴다**), `product_master` + `product_channels`, `group_mapping`(group 모듈 전용: `group_market_map`/`group_bundle_item`(brand 컬럼) + `group_erp_code`(전 브랜드 공통) + 업로드 임시 보관 `group_upload_stage` — 기존 기능과 **완전 분리**), `match_*`(이미지 대조), `soldout_target`/`soldout_run`(품절 관리).
- **회사 분기(JKM / 투윙스)** — `src/lib/company`. 후정산금·마이너스·그룹은 회사별, 상품 마스터·이미지 대조는 공용. 선택은 헤더 토글 → 쿠키(서버는 `company/server.ts` 로 읽음)이고, 토글은 회사별 페이지(`COMPANY_SCOPED_PATHS`)에서만 보인다. Server Action 은 클라이언트가 보낸 회사 키를 `companySchema` 로 반드시 검증한다.
- `src/db/client.ts` — HMR 시 connection 누적 방지 싱글톤.
- Server Action 은 `src/lib/{cal-amount,products,group,group/gen}/actions.ts`.
- 마이그레이션 SQL 은 `drizzle/*.sql`. 스키마 수정 후 `pnpm db:generate` → `pnpm db:migrate`.

### 분석 결과 영속화
`src/app/(dashboard)/minus/analysis-store.ts` — **메모리(모듈 스코프, SPA 메뉴 이동 복귀용)** + **IndexedDB(전체 새로고침/다음 방문용)** 2계층. localStorage 는 수천 행에 용량 초과라 쓰지 않는다.

### 그룹 업로드 생성 (group 모듈, `src/lib/group/`)
사방넷 "미매핑 주문"(`no_mapping.xlsx`)을 사방넷 그룹상품 등록 파일(`group_upload.xlsx`, 13컬럼 A~M)로 변환한다. minus 와 마찬가지로 **엑셀은 클라이언트에서 파싱**하고 DB 조회만 Server Action 으로 한다. **2단계 / 2페이지** 구조:
**브랜드(2026-12, `src/lib/group/brands.ts` `GROUP_BRANDS`)** — 회사 → 브랜드 1:N(CJ제일제당 `cj`·밸루어 `velour` = JKM, 투윙스는 아직 없음). **상품 마스터만 브랜드별**이고 양식이 달라 파서가 다르다(CJ `parse.ts`, 밸루어 `parse-velour.ts`). **ERP 코드표는 전 브랜드 공통** 한 파일. ERP 코드표를 찾는 키도 브랜드마다 다르다(`erpLookup`: CJ=자체코드, 밸루어=ERP 코드).
1. **`/group-sources` (매핑 소스 적재)** — 브랜드별 상품 마스터(채널별 마켓코드·자체코드·묶음 수식) + 공통 ERP 코드표(자체코드→ERPia 코드/상품명)를 파싱해 **그 브랜드만 비우고 새로** 적재. Server Action body 제한(1MB) 때문에 `src/lib/group/upload.ts` 가 청크(`CHUNK_SIZE=2000`)로 `stageGroupChunk` → `group_upload_stage` 에 임시 보관한 뒤, `commitGroup*Upload` 가 **한 트랜잭션**(advisory lock)으로 기존 행 삭제 + 임시분 insert + 건수 검증을 한다. 중간에 끊기거나 건수가 안 맞으면 롤백돼 기존 데이터가 그대로 남는다.
2. **`/group-upload` (생성)** — `no_mapping.xlsx`(브랜드 섞인 한 파일) 파싱(`gen/parse.ts`) → Server Action `resolveGroupUpload`(`gen/actions.ts`)가 선택 회사의 브랜드 안에서 벌크 `IN` 조회(마켓코드→`group_market_map`→단품 `group_erp_code` / 복합 `group_bundle_item`→`group_erp_code`) → 조립 규칙은 순수 함수 `gen/resolve.ts` `assembleGroupUpload`(테스트 있음) → 클라이언트에서 엑셀 빌드/다운로드(`gen/build.ts`, 파일·시트 이름 "그룹상품등록"). 매핑 실패 행은 출력 제외 + 미매핑 경고 목록(A 정책).

컬럼 정의는 두 곳에만 둔다: `src/lib/group/mapping.ts`(소스: `PRODUCT_MASTER_RAW`/`PRODUCT_INFO`), `src/lib/group/gen/mapping.ts`(입출력: `NO_MAPPING`/`OUTPUT_HEADERS`). **상품 마스터는 letter 가 아니라 헤더 이름으로 자동 탐지**한다(2026-10, `parse.ts` `detectMasterLayout`) — 채널 신설·월 매입가 추가·헤더 행 이동이 잦아서다(2607 트러스테이, 261001 홈앤쇼핑 Q~S·서브원 AW + 헤더 4→5행). 헤더 행 = `사방넷 코드` 가 있는 행, 채널 범위 = `사방넷 코드` 다음 ~ `상품명` 직전, 묶음 수식 = 가장 오른쪽 `NN월 매입가`. 필수 헤더(`사방넷 코드`/`상품명`/`자재코드`/`상품구분`/`구성`/`NN월 매입가`)를 못 찾으면 에러로 차단. 업로드 미리보기에 인식 결과(헤더 행·채널 수·묶음 기준 열)를 표시.

**비즈니스 룰(사용자 확정, 임의 변경 금지):**
- **묶음(복합) 역참조 키 = 사방넷코드(D), ★자체코드 아님.** ★A_B_… 코드는 구성품만 인코딩하고 **수량은 인코딩하지 않아**, 같은 구성·다른 수량 SKU(x3/x6/x12)가 ★코드를 공유 → ★키로 묶으면 첫 변형으로 수량이 뭉개진다(2026-06-17 버그, `drizzle/0007_fix_bundle_sabangnet_key.sql`). 내품 구성은 최신 월 매입가 수식 `({열}{행}*{수량})` 에서 추출 — 수식 letter 는 탐지된 묶음 수식 컬럼에서 파생(`bundleFormulaRe`).
- 그룹상품명(B) 생성 규칙은 `gen/name.ts` `buildGroupName`(단품/묶음 포맷, 묶음 2번째+ 내품의 브랜드 접두 제거). 채널 라벨은 minus 의 `normalizeSalesType` 를 **재사용**한다.

### 페이지 / 레이아웃
`src/app/(dashboard)/` route group + 공용 `layout.tsx`(사이드바·헤더). 구현된 페이지: `/minus`(분석), `/group-upload`(그룹 생성)·`/group-sources`(그룹 매핑 소스), `/products`(상품 마스터), `/cal-amount`(후정산금 관리), `/image-match`(이미지 대조 — 대상 엑셀 업로드도 이 화면의 대화창에서, 별도 관리 메뉴 없음), `/soldout`(품절 관리 — 품절·확인 실패만 보여 주는 표 + 목록 업로드 대화창). 테이블은 TanStack Table, 컬럼 표시/숨김·헤더 엑셀식 필터(매출구분/브랜드명/구분)·CSV 내보내기 포함. 메뉴는 `src/components/sidebar.tsx` `NAV_SECTIONS`.

## shadcn/ui 는 base-ui 기반

UI 컴포넌트는 내부적으로 `@base-ui/react` 를 쓴다(Radix 아님). 주의:
- 트리거는 **`render` prop** 패턴: `<PopoverTrigger render={<Button … />} />`, `<DropdownMenuTrigger render={<Button … />} />`.
- `DropdownMenuLabel`(GroupLabel)은 반드시 `<DropdownMenuGroup>` 안에 있어야 한다(아니면 런타임 에러).
- 새 패턴은 `.claude/skills/shadcn-patterns` 참조.

## .claude 하네스 & 설계 문서

- `.claude/skills/` 에 프로젝트 컨벤션이 인코딩돼 있다: `excel-mapping`(파싱/JOIN/letter — ※ 단 group 의 상품 마스터는 예외로 **헤더 이름 탐지**, letter 로 되돌리지 말 것), `profit-calc`(수식 원본), `supabase-drizzle`(DB), `shadcn-patterns`(UI), `ux-patterns`, `integration-check`, 오케스트레이터 `feature-build`. 해당 작업 시 먼저 참조.
- `_workspace/*.md` = 모듈별 설계 문서(요구사항/UIUX/스키마/파이프라인/QA). 구현이 앞서가 문서가 뒤처질 수 있으니 **코드를 우선 신뢰**하고 문서는 의도 파악용으로 본다.

## 알아둘 점

- `src/app/(dashboard)/minus/minus-analyze-client.tsx` 는 파일 내 BOM 문자 때문에 **git 이 바이너리로 감지**한다 → 커밋 시 line diff(insertions/deletions)가 0 으로 표시되지만 변경은 정상 반영된다. ripgrep 도 이 파일을 바이너리로 보므로 검색은 텍스트 모드(`grep -a`)를 쓴다.
