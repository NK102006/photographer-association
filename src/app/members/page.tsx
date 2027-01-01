import Link from "next/link";
import { Avatar, Page, Pager } from "@/components/ui";
import { isApproved, requireUser } from "@/lib/auth";
import { formatDay, lastDay, today } from "@/lib/calendar";
import { getLang, getT } from "@/lib/i18n";
import { consume } from "@/lib/rate-limit";
import { daySchema, MAX_SEARCH_WORDS, rowIdSchema, searchWords } from "@/lib/validation";
import { searchMembers } from "@/services/directory";
import { getList } from "@/services/lists";

const label = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1 font-semibold";

export default async function MembersPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const [t, lang] = await Promise.all([getT(), getLang()]);
  if (!isApproved(user)) return <Page title={t("nav_search")}><p className="panel">{t("s_waiting")}</p></Page>;

  if (!(await consume([{ key: `search:${user.id}`, max: 120, minutes: 15 }]))) {
    return <Page title={t("nav_search")}><p className="panel">{t("err_rate")}</p></Page>;
  }

  const params = await searchParams;
  const text = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value.replace(/\0/g, "").trim().slice(0, 80) : "";
  };
  const id = (key: string) => rowIdSchema.safeParse(text(key)).data;
  const filters = { name: text("name"), category: id("category"), city: id("city"), date: text("date"), equipment: text("equipment") };
  const day = daySchema.safeParse(filters.date).data;
  const badDate = !!filters.date && !day;
  const tooManyWords = searchWords(filters.equipment).length > MAX_SEARCH_WORDS;
  const [categories, cities, result] = await Promise.all([
    getList("categories"), getList("cities"),
    // Conditions that cannot be searched must not quietly be left out.
    badDate || tooManyWords ? null : searchMembers({
      name: filters.name, categoryId: filters.category, cityId: filters.city, day,
      equipment: filters.equipment, page: id("page") ?? 1,
    }),
  ]);
  const name = (item: { nameEn: string; nameGu: string }) => (lang === "gu" ? item.nameGu : item.nameEn);
  const pageHref = (page: number) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) search.set(key, String(value));
    if (page > 1) search.set("page", String(page));
    return `/members?${search}`;
  };

  return (
    <Page title={t("nav_search")}>
      <form action="/members" className="panel grid gap-x-3 gap-y-4 min-[360px]:grid-cols-2 sm:gap-x-5 xl:grid-cols-3">
        <label className={`${label} min-[360px]:max-sm:col-span-2`}>{t("s_work")}
          <select name="category" defaultValue={filters.category ?? ""} className="input font-normal">
            <option value="">{t("s_any")}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{name(c)}</option>)}
          </select>
        </label>
        <label className={label}>{t("s_date")}
          <input type="date" name="date" min={today()} max={lastDay()} defaultValue={filters.date}
            aria-invalid={badDate} aria-describedby={badDate ? "date-error" : undefined} className="input font-normal" />
          {badDate && <span id="date-error" className="error">{t("err_days")}</span>}
        </label>
        <label className={label}>{t("f_city")}
          <select name="city" defaultValue={filters.city ?? ""} className="input font-normal">
            <option value="">{t("s_any")}</option>
            {cities.map((c) => <option key={c.id} value={c.id}>{name(c)}</option>)}
          </select>
        </label>
        <label className={`${label} min-[360px]:max-sm:col-span-2`}>{t("s_equipment")}
          <input type="search" name="equipment" defaultValue={filters.equipment} maxLength={80}
            aria-invalid={tooManyWords} aria-describedby={tooManyWords ? "words-error" : undefined}
            placeholder={t("s_equipment_hint")} className="input font-normal" />
          {tooManyWords && <span id="words-error" className="error">{t("err_words")}</span>}
        </label>
        <label className={`${label} min-[360px]:max-sm:col-span-2`}>{t("s_name")}
          <input type="search" name="name" defaultValue={filters.name} maxLength={80} className="input font-normal" />
        </label>
        <div className="flex flex-wrap items-end gap-2 min-[360px]:max-sm:col-span-2">
          <button className="btn">{t("search")}</button>
          <Link href="/members" className="btn btn-quiet">{t("s_reset")}</Link>
        </div>
      </form>

      {result && (
        <div>
          <p>{t("s_found")} <strong className="tabular-nums">{result.total}</strong></p>
          {day && <p className="text-muted">{t("s_on")} {formatDay(day, lang)}. {t("s_date_note")}</p>}
        </div>
      )}
      {result && (result.rows.length === 0 ? <p className="panel">{t("s_none")}</p> : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {result.rows.map((m) => (
            <li key={m.id}>
              <Link href={`/members/${m.id}`} prefetch={false}
                className="group flex h-full overflow-hidden rounded-xl bg-white text-ink no-underline outline-offset-2 hover:outline-2 hover:outline-teal focus-visible:outline-3 focus-visible:outline-marigold">
                <Avatar userId={m.id} name={m.fullName} photoAt={m.photoAt} size="w-28 min-h-32 self-stretch" />
                <span className="grid min-w-0 flex-1 content-center justify-items-start gap-0.5 p-4 leading-normal">
                  <strong className="text-xl leading-snug group-hover:text-teal">{m.fullName}</strong>
                  <span>{m.categories.map(name).join(", ")}</span>
                  <span className="text-muted">
                    {[m.city && name(m.city), m.experienceYears !== null && `${m.experienceYears} ${t("m_years")}`].filter(Boolean).join(", ")}
                  </span>
                  {day && (
                    <span className={m.dayStatus ? "tag mt-1 bg-good-soft text-good" : "text-muted"}>
                      {m.dayStatus ? `✓ ${t("cal_available")}` : t("cal_unmarked")}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ))}
      {result && <Pager page={result.page} pages={result.pages} href={pageHref} />}
    </Page>
  );
}
