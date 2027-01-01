"use client";

import { useT } from "@/components/i18n-provider";

export default function ErrorPage() {
  const t = useT();
  return (
    <main className="mx-auto grid max-w-xl justify-items-start gap-5 px-4 py-12">
      <h1>{t("err_generic")}</h1>
      <button type="button" className="btn" onClick={() => window.location.reload()}>{t("retry")}</button>
    </main>
  );
}
