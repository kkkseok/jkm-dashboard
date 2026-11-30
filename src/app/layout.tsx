import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { getCompany } from "@/lib/company/server";

export const metadata: Metadata = {
  title: "JKM Dashboard",
  description: "판매채널 운영 분석 및 후정산금 관리 대시보드",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // 회사별 브랜드색(globals.css [data-company]) — 첫 화면부터 맞는 색으로 그리도록 서버에서 설정.
  const company = await getCompany();
  return (
    <html
      lang="ko"
      suppressHydrationWarning
      data-company={company}
      className="h-full antialiased"
    >
      <head>
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="anonymous" />
        {/* Pretendard Variable (동적 서브셋). 미접속 시 system-ui·맑은 고딕 등으로 폴백. */}
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css"
        />
      </head>
      <body className="min-h-full flex flex-col font-sans">
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem={false}
          disableTransitionOnChange
        >
          {children}
          <Toaster richColors position="top-center" />
        </ThemeProvider>
      </body>
    </html>
  );
}
