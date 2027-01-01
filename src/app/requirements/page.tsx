import Link from "next/link";
import { cardGrid, RequirementCard } from "@/components/requirements";
import { Page, Pager } from "@/components/ui";
import { isApproved, requireUser } from "@/lib/auth";
import { lastDay, today } from "@/lib/calendar";
import { getLang, getT } from "@/lib/i18n";
import { daySchema, rowIdSchema } from "@/lib/validation";
import { getList } from "@/services/lists";
import { listPending } from "@/services/requirements";

const label = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1 font-semibold";

export default async function RequirementsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const [t, lang, params] = await Promise.all([getT(), getLang(), searchParams]);
  if (!isApproved(user)) return <Page title={t("nav_requirements")}><p className="panel">{t("s_waiting")}</p></Page>;
  const id = (key: string) => rowIdSchema.safeParse(params[key]).data;
  const date = typeof params.date === "string" ? params.date.slice(0, 20) : "";
  const day = daySchema.safeParse(date).data;
  const badDate = !!date && !day;
  const filters = { category: id("category"), city: id("city"), date: day };
  const [categories, cities, result] = await Promise.all([
    getList("categories"), getList("cities"),
    badDate ? null : listPending(user.id, { categoryId: filters.category, cityId: filters.city, day, page: id("page") }),
  ]);
  const name = (item: { nameEn: string; nameGu: string }) => (lang === "gu" ? item.nameGu : item.nameEn);
  const pageHref = (page: number) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) search.set(key, String(value));
    if (page > 1) search.set("page", String(page));
    return `/requirements?${search}`;
  };
  return (
    <Page title={t("nav_requirements")} actions={<>
      <Link href="/requirements/new" className="btn">{t("req_new")}</Link>
      {/* Large screens have these in the sidebar. */}
      <Link href="/requirements/posts" className="btn btn-quiet lg:hidden">{t("req_my_posts")}</Link>
      <Link href="/requirements/jobs" className="btn btn-quiet lg:hidden">{t("req_my_jobs")}</Link>
    </>}>
      <form action="/requirements" className="panel grid gap-x-3 gap-y-4 min-[360px]:grid-cols-2 sm:gap-x-5 xl:grid-cols-[1fr_1fr_1fr_auto]">
        <label className={label}>{t("s_work")}
          <select name="category" defaultValue={filters.category ?? ""} className="input font-normal">
            <option value="">{t("s_any")}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{name(c)}</option>)}
          </select>
        </label>
        <label className={label}>{t("f_city")}
          <select name="city" defaultValue={filters.city ?? ""} className="input font-normal">
            <option value="">{t("s_any")}</option>
            {cities.map((c) => <option key={c.id} value={c.id}>{name(c)}</option>)}
          </select>
        </label>
        <label className={`${label} min-[360px]:max-sm:col-span-2`}>{t("s_date")}
          <input type="date" name="date" min={today()} max={lastDay()} defaultValue={date} aria-invalid={badDate}
            aria-describedby={badDate ? "date-error" : undefined} className="input font-normal" />
          {badDate && <span id="date-error" className="error">{t("err_days")}</span>}
        </label>
        <div className="flex flex-wrap items-end gap-2 min-[360px]:max-sm:col-span-2">
          <button className="btn">{t("search")}</button>
          <Link href="/requirements" className="btn btn-quiet">{t("s_reset")}</Link>
        </div>
      </form>
      {result && <h2>{t("req_pending")} ({result.total})</h2>}
      {result && (result.rows.length === 0 ? <p className="panel">{t("req_none")}</p> : (
        <ul className={cardGrid}>{result.rows.map((r) => <li key={r.id}><RequirementCard item={r} tag={r.matches} /></li>)}</ul>
      ))}
      {result && <Pager page={result.page} pages={result.pages} href={pageHref} />}
    </Page>
  );
}
