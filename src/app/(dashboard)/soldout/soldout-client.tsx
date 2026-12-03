"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { ExternalLinkIcon, SearchIcon, UploadIcon } from "lucide-react"
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table"

import { UploadCard } from "@/components/excel-upload-card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { previewSoldoutUpload, replaceSoldoutTargets } from "@/lib/soldout/actions"
import { parseSoldoutSource } from "@/lib/soldout/parse"
import type { SoldoutDashboard, SoldoutParseResult, SoldoutRow, SoldoutUploadDiff } from "@/lib/soldout/types"

const koInt = new Intl.NumberFormat("ko-KR")
/** 서버(UTC)·브라우저 어디서 렌더해도 같은 문자열이 나오게 KST 고정. */
const kstFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})
const kstDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }) // YYYY-MM-DD

type Shown = "on_sale" | "soldout" | "failed" | "pending" | "skipped"
const shown = (r: SoldoutRow): Shown => r.status ?? (r.supported ? "pending" : "skipped")

const STATUS: Record<Shown, { label: string; className: string }> = {
  soldout: { label: "품절", className: "bg-destructive/10 text-destructive" },
  failed: { label: "확인 실패", className: "bg-warning/15 text-warning" },
  on_sale: { label: "판매중", className: "border-border text-muted-foreground" },
  pending: { label: "확인 전", className: "bg-muted text-muted-foreground" },
  skipped: { label: "확인 안 함", className: "bg-muted text-muted-foreground" },
}

type Filter = "soldout" | "failed" | "all"

export function SoldoutClient({ data, stale }: { data: SoldoutDashboard; stale: boolean }) {
  const [filter, setFilter] = React.useState<Filter>("soldout")
  const [search, setSearch] = React.useState("")
  const [sorting, setSorting] = React.useState<SortingState>([])

  const count = (s: Filter) => (s === "all" ? data.rows.length : data.rows.filter((r) => r.status === s).length)

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    return data.rows
      .filter((r) => filter === "all" || r.status === filter)
      .filter(
        (r) =>
          !q ||
          r.matCode.toLowerCase().includes(q) ||
          r.productName.toLowerCase().includes(q) ||
          r.channel.toLowerCase().includes(q),
      )
  }, [data.rows, filter, search])

  const columns = React.useMemo<ColumnDef<SoldoutRow>[]>(
    () => [
      { accessorKey: "matCode", header: "자재코드", cell: ({ getValue }) => <span className="tabular-nums">{getValue<string>()}</span> },
      {
        accessorKey: "productName",
        header: "상품명",
        cell: ({ getValue }) => (
          <span className="block max-w-[26rem] truncate" title={getValue<string>()}>
            {getValue<string>()}
          </span>
        ),
      },
      { accessorKey: "channel", header: "채널" },
      {
        id: "status",
        accessorFn: (r) => STATUS[shown(r)].label,
        header: "상태",
        cell: ({ row }) => {
          const s = STATUS[shown(row.original)]
          return (
            <Badge variant="outline" className={cn("border-transparent", s.className)}>
              {s.label}
            </Badge>
          )
        },
      },
      {
        id: "since",
        // 판매중은 날짜를 비워 품절·확인 실패가 시작된 날만 보이게 한다.
        accessorFn: (r) => (r.status && r.status !== "on_sale" && r.statusSince ? kstDate.format(new Date(r.statusSince)) : ""),
        header: "확인일",
        cell: ({ getValue }) => <span className="text-xs tabular-nums">{getValue<string>()}</span>,
      },
      {
        id: "link",
        header: "링크",
        enableSorting: false,
        cell: ({ row }) => (
          <a
            className="inline-flex items-center gap-0.5 text-xs underline-offset-2 hover:underline"
            href={row.original.url}
            target="_blank"
            rel="noreferrer"
          >
            열기
            <ExternalLinkIcon className="size-3" />
          </a>
        ),
      },
    ],
    [],
  )

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const cards: { key: Filter; label: string; tone: string }[] = [
    { key: "soldout", label: "품절", tone: "text-destructive" },
    { key: "failed", label: "확인 실패", tone: "text-warning" },
    { key: "all", label: "전체", tone: "" },
  ]

  return (
    <div className="space-y-6">
      {data.lastError && (
        <Alert variant="destructive">
          <AlertTitle>마지막 확인이 정상적으로 끝나지 않았습니다</AlertTitle>
          <AlertDescription>일부 상품은 이전 결과일 수 있습니다. 관리자에게 문의해 주세요.</AlertDescription>
        </Alert>
      )}
      {stale && (
        <Alert variant="destructive">
          <AlertTitle>자동 확인이 오래 실행되지 않았습니다</AlertTitle>
          <AlertDescription>
            {data.lastCheckedAt ? "마지막 확인 후 하루 반이 넘게 지났습니다." : "아직 확인한 적이 없습니다."} 매일 06:00 자동
            확인이 멈췄을 수 있으니 관리자에게 문의해 주세요.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-3 gap-3 sm:max-w-xl">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFilter(c.key)}
            aria-pressed={filter === c.key}
            className={cn(
              "rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted/50",
              filter === c.key && "border-primary ring-2 ring-primary/20",
            )}
          >
            <div className="text-xs text-muted-foreground">{c.label}</div>
            <div className={cn("mt-1 text-xl font-semibold tabular-nums", count(c.key) > 0 && c.tone)}>
              {koInt.format(count(c.key))}
            </div>
          </button>
        ))}
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="자재코드·상품명·채널 검색"
              className="pl-8"
            />
          </div>
          <span className="text-sm text-muted-foreground">
            {koInt.format(filtered.length)}건 표시 · 마지막 확인{" "}
            {data.lastCheckedAt ? kstFmt.format(new Date(data.lastCheckedAt)) : "없음"}
          </span>
          <div className="ml-auto">
            <SoldoutUploadDialog total={data.rows.length} lastRegisteredAt={data.lastRegisteredAt} />
          </div>
        </div>

        {/* 표 안에서만 스크롤 — 열 제목은 고정한다. */}
        <div className="overflow-hidden rounded-lg border [&>[data-slot=table-container]]:max-h-[max(20rem,calc(100dvh-22rem))] [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((h) => (
                    <TableHead
                      key={h.id}
                      onClick={h.column.getCanSort() ? h.column.getToggleSortingHandler() : undefined}
                      className={cn(h.column.getCanSort() && "cursor-pointer select-none")}
                    >
                      {flexRender(h.column.columnDef.header, h.getContext())}
                      {{ asc: " ▲", desc: " ▼" }[h.column.getIsSorted() as string] ?? ""}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                    {data.rows.length === 0
                      ? "등록된 목록이 없습니다. 오른쪽 위 [목록 업로드]로 엑셀을 올려 주세요."
                      : filter === "soldout" && !search.trim()
                        ? "품절인 상품이 없습니다."
                        : "조건에 맞는 항목이 없습니다."}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  )
}

// ── 목록 업로드 ───────────────────────────────────────

type Preview = SoldoutParseResult & { diff: SoldoutUploadDiff }

/** 파싱 직후 DB 와 비교한 결과까지 묶어 미리보기에 넘긴다. */
async function parseWithDiff(file: File): Promise<Preview> {
  const parsed = await parseSoldoutSource(file)
  if (parsed.rows.length === 0) throw new Error("등록할 주소가 없습니다.")
  return { ...parsed, diff: await previewSoldoutUpload(parsed.rows) }
}

/** 확인 대상 목록 엑셀 업로드. 올린 목록으로 교체하되, 그대로 남는 주소는 확인 결과를 유지한다. */
function SoldoutUploadDialog({ total, lastRegisteredAt }: { total: number; lastRegisteredAt: string | null }) {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const num = (n: number) => <span className="font-medium tabular-nums">{koInt.format(n)}</span>

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <UploadIcon />
        목록 업로드
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>품절 확인 목록 업로드</DialogTitle>
            <DialogDescription>
              올린 목록으로 교체됩니다. 그대로 남는 주소는 확인 결과가 유지되고, 새 주소는 다음 자동 확인(매일 06:00) 때
              확인됩니다.
            </DialogDescription>
          </DialogHeader>
          {/* 닫으면 언마운트 → 다시 열 때 업로드 카드 상태를 새로 시작 */}
          {open && (
            <UploadCard<Preview>
              title="확인 목록"
              lastCount={total}
              lastUpdatedAt={lastRegisteredAt}
              parse={parseWithDiff}
              upload={async (p, onProgress) => {
                onProgress(0, p.rows.length)
                await replaceSoldoutTargets(p.rows)
                onProgress(p.rows.length, p.rows.length)
              }}
              warnings={() => []}
              doneToast={(p) => `목록 ${koInt.format(p.rows.length)}건 반영 (추가 ${koInt.format(p.diff.added)})`}
              onDone={() => router.refresh()}
              renderPreview={(p) => (
                <div className="space-y-1">
                  <p>
                    {num(p.rows.length)}건 · 추가 {num(p.diff.added)} · 유지 {num(p.diff.kept)} · 삭제 {num(p.diff.removed)}
                  </p>
                  {p.diff.removed > 0 && (
                    <p className="text-xs text-warning">
                      목록에서 빠진 주소 {koInt.format(p.diff.removed)}건은 확인 결과와 함께 삭제됩니다.
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    자동 확인 대상 {koInt.format(p.stats.supportedCount)} · 제외: 주소 아님{" "}
                    {koInt.format(p.stats.skippedCount)} · 같은 주소 {koInt.format(p.stats.dupCount)}
                  </p>
                </div>
              )}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
