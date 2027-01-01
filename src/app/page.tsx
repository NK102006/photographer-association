import Link from "next/link";
import { redirect } from "next/navigation";
import { homeFor } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { getCurrentUser } from "@/lib/session";

export default async function LandingPage() {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user));
  const t = await getT();
  return (
    <main>
      <section className="overflow-hidden bg-teal-deep text-white">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 pt-10 pb-14 sm:px-6 lg:pt-20 lg:pb-24">
          <h1 className="max-w-[14ch] text-[clamp(2.75rem,7.5vw,5.25rem)]">{t("landing_title")}</h1>
          <p className="max-w-[54ch] text-lg text-[#d3e3e5]">{t("landing_body")}</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/register" className="btn min-h-13 border-marigold bg-marigold px-7 text-lg text-ink hover:bg-[#ffc548]">{t("register")}</Link>
            <Link href="/login" className="btn min-h-13 border-white/60 bg-transparent px-7 text-lg hover:bg-white/10">{t("login")}</Link>
          </div>
          <p className="text-[#a9c6cb]">{t("landing_members_only")}</p>
        </div>
      </section>
      <section className="mx-auto grid max-w-6xl gap-6 px-4 py-12 sm:px-6 lg:py-16">
        <h2 className="text-3xl">{t("how_title")}</h2>
        <ol className="grid gap-6 md:grid-cols-3 md:gap-10">
          {(["how_register", "how_approve", "how_find"] as const).map((key, i) => (
            <li key={key} className="flex gap-4 md:grid md:content-start md:gap-2">
              <span aria-hidden className="w-8 shrink-0 text-5xl leading-none font-extrabold text-rani" style={{ fontStretch: "75%" }}>{i + 1}</span>
              <p className="max-w-[38ch] text-lg">{t(key)}</p>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
