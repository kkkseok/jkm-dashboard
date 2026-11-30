"use client";

import { COMPANIES } from "@/lib/company";
import { cn } from "@/lib/utils";
import { useCompany } from "@/components/company-provider";

/**
 * 헤더의 [JKM | 투윙스] 전환 버튼.
 * 선택 색은 `bg-primary` — 회사별 브랜드색(globals.css [data-company])을 따라 화면 전체와 같이 바뀐다.
 */
export function CompanySwitcher() {
  const { company, setCompany, pending } = useCompany();

  return (
    <div
      role="group"
      aria-label="회사 선택"
      aria-busy={pending}
      className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5"
    >
      {COMPANIES.map((c) => {
        const active = c.key === company;
        return (
          <button
            key={c.key}
            type="button"
            aria-pressed={active}
            data-company={c.key}
            onClick={() => setCompany(c.key)}
            className={cn(
              "h-7 rounded-md px-3 text-xs font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}
