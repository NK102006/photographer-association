import "@fontsource-variable/anek-gujarati/standard.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { I18nProvider } from "@/components/i18n-provider";
import { SiteFrame } from "@/components/ui";
import { getLang } from "@/lib/i18n";

export const metadata: Metadata = {
  title: { default: "KPA", template: "%s | KPA" },
  description: "KPA photographers' portal",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#08343d" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const lang = await getLang();
  return (
    <html lang={lang}>
      <body>
        <I18nProvider lang={lang}>
          <SiteFrame>{children}</SiteFrame>
        </I18nProvider>
      </body>
    </html>
  );
}
