import { DashboardShell } from "@/components/dashboard-shell";
import { CompanyProvider } from "@/components/company-provider";
import { getCompany } from "@/lib/company/server";

/**
 * 대시보드 공용 레이아웃.
 * 선택 회사(쿠키)를 서버에서 읽어 내려준다 — 화면 구성은 `DashboardShell`(클라이언트).
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const company = await getCompany();
  return (
    <CompanyProvider initialCompany={company}>
      <DashboardShell>{children}</DashboardShell>
    </CompanyProvider>
  );
}
