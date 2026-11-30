"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setCompany as saveCompany } from "@/lib/company/actions";
import type { Company } from "@/lib/company";

type CompanyContextValue = {
  company: Company;
  setCompany: (next: Company) => void;
  /** 쿠키 저장 + 서버 데이터 새로고침 진행 중. */
  pending: boolean;
};

const CompanyContext = createContext<CompanyContextValue | null>(null);

/**
 * 선택 회사(JKM/투윙스) 컨텍스트.
 *
 * 초기값은 서버(layout)가 쿠키에서 읽어 내려준다 → 첫 화면부터 깜빡임 없이 맞는 회사.
 * 전환 시 쿠키를 저장한 뒤 `router.refresh()` 로 Server Component 데이터를 다시 받는다.
 */
export function CompanyProvider({
  initialCompany,
  children,
}: {
  initialCompany: Company;
  children: React.ReactNode;
}) {
  const [company, setCompanyState] = useState<Company>(initialCompany);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  // 브랜드색 즉시 반영 — 서버 왕복을 기다리지 않고 <html data-company> 를 바로 바꾼다.
  useEffect(() => {
    document.documentElement.dataset.company = company;
  }, [company]);

  function setCompany(next: Company) {
    if (next === company) return;
    const prev = company;
    setCompanyState(next);
    startTransition(async () => {
      try {
        await saveCompany(next);
        router.refresh();
      } catch (e) {
        setCompanyState(prev);
        toast.error(
          `회사 전환에 실패했습니다: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    });
  }

  return (
    <CompanyContext.Provider value={{ company, setCompany, pending }}>
      {children}
    </CompanyContext.Provider>
  );
}

export function useCompany(): CompanyContextValue {
  const ctx = useContext(CompanyContext);
  if (!ctx) {
    throw new Error("useCompany 는 CompanyProvider 안에서만 쓸 수 있습니다");
  }
  return ctx;
}
