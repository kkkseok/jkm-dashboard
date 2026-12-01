"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { UploadCard } from "@/components/excel-upload-card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { type Company, companyLabel } from "@/lib/company"
import { type GroupBrand, groupBrandsOf } from "@/lib/group/brands"
import { parseProductInfo, parseProductMasterRaw } from "@/lib/group/parse"
import { parseVelourMaster } from "@/lib/group/parse-velour"
import {
  checkMasterAgainstDb,
  uploadProductInfoData,
  uploadProductMasterData,
} from "@/lib/group/upload"
import type { GroupSourceStatus } from "@/lib/group/actions"
import type {
  ErpCoverage,
  ProductInfoParseResult,
  ProductMasterParseResult,
  VelourMasterParseResult,
} from "@/lib/group/types"

const koInt = new Intl.NumberFormat("ko-KR")
const fmt = (n: number) => koInt.format(n)

type WithCoverage<T> = T & { coverage: ErpCoverage }

/**
 * 그룹 매핑 소스 화면.
 *
 * 왼쪽: 상품 마스터 원본 — 선택 회사의 브랜드 탭 → 그 브랜드 파서/업로드 카드. 업로드는 그 브랜드만 교체.
 * 오른쪽: ERP 코드표 — 전 브랜드 공통 카드 하나.
 * 마스터 미리보기는 DB 와 대조해 (1) 다른 브랜드와 마켓코드가 겹치면 막고 (2) 공통 ERP 코드표에
 * 없는 코드 수를 보여준다(그룹 생성 시 미매핑이 될 것들 — ERP 코드표를 먼저 갱신할지 판단 근거).
 */
export function GroupSourcesClient({
  company,
  status,
}: {
  company: Company
  status: GroupSourceStatus
}) {
  const router = useRouter()
  const brands = groupBrandsOf(company)
  const refresh = () => router.refresh()

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        상품 마스터 원본은 <span className="font-medium text-foreground">브랜드별</span>로, ERP
        코드표는 <span className="font-medium text-foreground">전 브랜드 공통</span>으로 관리합니다.
        각 업로드는 해당 범위의 데이터만 교체합니다.
      </p>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <SectionTitle
            title="상품 마스터 원본"
            hint={`브랜드별 · ${companyLabel(company)}`}
          />
          {brands.length === 0 ? (
            <Alert>
              <AlertTitle>등록된 브랜드가 없습니다</AlertTitle>
              <AlertDescription>
                {companyLabel(company)}에는 아직 그룹 매핑 브랜드가 없습니다. 헤더에서 다른 회사를
                선택하세요.
              </AlertDescription>
            </Alert>
          ) : (
            <Tabs defaultValue={brands[0].key}>
              <TabsList>
                {brands.map((b) => (
                  <TabsTrigger key={b.key} value={b.key} className="gap-2 px-3">
                    {b.label}
                    <Badge variant="secondary" className="tabular-nums">
                      {fmt(status.brands[b.key].marketCount)}
                    </Badge>
                  </TabsTrigger>
                ))}
              </TabsList>
              {brands.map((b) => (
                <TabsContent key={b.key} value={b.key}>
                  <BrandMasterCard brand={b.key} status={status} onDone={refresh} />
                </TabsContent>
              ))}
            </Tabs>
          )}
        </section>

        <section className="space-y-3">
          <SectionTitle title="ERP 코드표" hint="전 브랜드 공통" />
          <ErpCodeCard status={status} onDone={refresh} />
        </section>
      </div>
    </div>
  )
}

function SectionTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex h-8 items-baseline gap-2">
      <h2 className="text-base font-semibold">{title}</h2>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </div>
  )
}

/** 공통 ERP 코드표 등록 여부 한 줄. 없으면 경고색. */
function CoverageLine({ coverage, keyLabel }: { coverage: ErpCoverage; keyLabel: string }) {
  if (coverage.missing === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        ERP 코드표 대조 · {keyLabel} {fmt(coverage.checked)}개 모두 등록됨
      </p>
    )
  }
  return (
    <p className="text-xs font-medium text-warning" title={coverage.missingSample.join(", ")}>
      ERP 코드표에 없는 {keyLabel} {fmt(coverage.missing)}개 / {fmt(coverage.checked)}개 — 그룹 생성
      시 미매핑됩니다. ERP 코드표를 먼저 갱신하세요. (예: {coverage.missingSample.join(", ")})
    </p>
  )
}

function BrandMasterCard({
  brand,
  status,
  onDone,
}: {
  brand: GroupBrand
  status: GroupSourceStatus
  onDone: () => void
}) {
  const s = status.brands[brand]
  return brand === "cj" ? (
    <UploadCard<WithCoverage<ProductMasterParseResult>>
      title="CJ제일제당 상품 마스터"
      description="product_master_*.xlsx. 마켓코드 → 자체코드·상품명·구성수량과 묶음 구성(최신 월 매입가 수식)을 갱신합니다. CJ제일제당 데이터만 교체합니다."
      lastCount={s.marketCount}
      lastUpdatedAt={s.updatedAt}
      parse={async (file) => {
        const p = await parseProductMasterRaw(file)
        // CJ 는 공통 ERP 코드표를 자체코드로 찾는다 — 단품 자체코드 + 묶음 내품 자체코드.
        const keys = [
          ...p.marketRows.filter((r) => !r.isComposite && r.selfCode).map((r) => r.selfCode!),
          ...p.bundleRows.map((r) => r.componentSelfCode),
        ]
        return { ...p, coverage: await checkMasterAgainstDb("cj", p, keys) }
      }}
      upload={(p, onProgress) => uploadProductMasterData("cj", p, onProgress)}
      warnings={(p) => p.warnings}
      doneToast={(p) => `CJ제일제당 상품 마스터 ${fmt(p.stats.marketCount)}건 등록 완료`}
      onDone={onDone}
      renderPreview={(p) => (
        <div className="space-y-1">
          <p>
            마켓코드 <span className="font-medium tabular-nums">{fmt(p.stats.marketCount)}</span>건 ·
            묶음 <span className="font-medium tabular-nums">{fmt(p.stats.bundleCount)}</span>개(내품{" "}
            {fmt(p.stats.bundleItemCount)})
          </p>
          <p className="text-xs text-muted-foreground">
            마켓코드 중복 {fmt(p.stats.dupMarketCount)} · 묶음수식 실패{" "}
            {fmt(p.stats.bundleFormulaFailCount)} (첫 등장/표준수식만 반영)
          </p>
          <p className="text-xs text-muted-foreground" title={p.layout.channelNames.join(", ")}>
            읽은 위치 · 제목 행 {p.layout.headerRow}행 · 채널 {fmt(p.layout.channelNames.length)}종(
            {p.layout.channelRange.first}~{p.layout.channelRange.last}) · 묶음 기준{" "}
            {p.layout.bundleFormulaLabel} · {p.layout.cols.bundleFormula}열
          </p>
          <CoverageLine coverage={p.coverage} keyLabel="자체코드" />
        </div>
      )}
    />
  ) : (
    <UploadCard<WithCoverage<VelourMasterParseResult>>
      title="밸루어 상품 마스터"
      description="밸루어_product_master_*.xlsx (메인리스트 시트). 마켓코드 → ERP 코드·상품명·구성수량과 묶음 구성을 갱신합니다. 묶음 수량은 상품명의 x숫자개 기준. 밸루어 데이터만 교체합니다."
      lastCount={s.marketCount}
      lastUpdatedAt={s.updatedAt}
      parse={async (file) => {
        const p = await parseVelourMaster(file)
        // 밸루어는 자체코드가 없어 공통 ERP 코드표를 ERP 코드로 찾는다.
        return { ...p, coverage: await checkMasterAgainstDb("velour", p, p.erpCodes) }
      }}
      upload={(p, onProgress) => uploadProductMasterData("velour", p, onProgress)}
      warnings={(p) => p.warnings}
      doneToast={(p) => `밸루어 상품 마스터 ${fmt(p.stats.marketCount)}건 등록 완료`}
      onDone={onDone}
      renderPreview={(p) => (
        <div className="space-y-1">
          <p>
            상품 <span className="font-medium tabular-nums">{fmt(p.stats.productCount)}</span>행 ·
            마켓코드 <span className="font-medium tabular-nums">{fmt(p.stats.marketCount)}</span>건 ·
            묶음 <span className="font-medium tabular-nums">{fmt(p.stats.bundleCount)}</span>개(내품{" "}
            {fmt(p.stats.bundleItemCount)})
          </p>
          <p className="text-xs text-muted-foreground">
            Erpia 코드 없음(제외) {fmt(p.stats.noErpCount)} · 마켓코드 중복{" "}
            {fmt(p.stats.dupMarketCount)} · 묶음 실패 {fmt(p.stats.bundleFailCount)} · 수량 표기
            없음(각 1개) {fmt(p.stats.bundleQtyDefaultCount)}
          </p>
          <p className="text-xs text-muted-foreground" title={p.layout.channelNames.join(", ")}>
            읽은 위치 · 제목 행 {p.layout.headerRow}행 · 채널 {fmt(p.layout.channelCols.length)}종 ·
            사방넷 {p.layout.cols.sabangnetCode}열 · Erpia {p.layout.cols.erpCode}열 · 묶음 기준{" "}
            {p.layout.cols.bundleFormula}열(내품)
          </p>
          <CoverageLine coverage={p.coverage} keyLabel="ERP 코드" />
        </div>
      )}
    />
  )
}

function ErpCodeCard({ status, onDone }: { status: GroupSourceStatus; onDone: () => void }) {
  return (
    <UploadCard<ProductInfoParseResult>
      title="ERP 코드표"
      description="product_info.xlsx (ERPia 상품코드·상품명·자체코드). 모든 브랜드가 같이 씁니다 — CJ제일제당은 자체코드로, 밸루어는 ERP 코드로 찾습니다. 전체를 교체합니다."
      lastCount={status.erp.count}
      lastUpdatedAt={status.erp.updatedAt}
      parse={parseProductInfo}
      upload={uploadProductInfoData}
      warnings={(p) => p.warnings}
      doneToast={(p) => `ERP 코드 ${fmt(p.stats.erpCount)}건 등록 완료`}
      onDone={onDone}
      renderPreview={(p) => (
        <div className="space-y-1">
          <p>
            ERP 코드 <span className="font-medium tabular-nums">{fmt(p.stats.erpCount)}</span>건 · 자체코드
            있음 <span className="font-medium tabular-nums">{fmt(p.stats.selfCodeCount)}</span>건
          </p>
          <p className="text-xs text-muted-foreground">
            자체코드 미기입 {fmt(p.stats.erpCount - p.stats.selfCodeCount)} (ERP 코드로만 찾음) ·
            자체코드 중복 {fmt(p.stats.dupSelfCount)} (첫 행 사용) · ERP 코드 중복{" "}
            {fmt(p.stats.dupErpCount)} (첫 등장만)
          </p>
        </div>
      )}
    />
  )
}
