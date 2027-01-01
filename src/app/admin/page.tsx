import Link from "next/link";
import { Avatar, Page, Pager, StatusBadge } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { getLang, getT } from "@/lib/i18n";
import { countByStatus, listMembers, type Status } from "@/services/members";

const STATUSES: Status[] = ["pending", "approved", "rejected", "suspended"];

export default async function AdminPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();
  const params = await searchParams;
  const status = STATUSES.find((s) => s === params.status);
  const query = typeof params.q === "string" ? params.q.replace(/\0/g, "").trim().slice(0, 80) : "";
  const requested = Number(params.page);
  const [t, lang, totals, result] = await Promise.all([
    getT(), getLang(), countByStatus(),
    listMembers({ status, query, page: Number.isSafeInteger(requested) && requested > 0 ? requested : 1 }),
  ]);
  const href = (next: { status?: Status; page?: number }) => {
    const search = new URLSearchParams();
    if (next.status) search.set("status", next.status);
    if (query) search.set("q", query);
    if (next.page && next.page > 1) search.set("page", String(next.page));
    return search.size ? `/admin?${search}` : "/admin";
  };
  const date = new Intl.DateTimeFormat(lang === "gu" ? "gu-IN" : "en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
  const all = STATUSES.reduce((sum, s) => sum + totals[s], 0);
  const tabs: [Status | undefined, string, number][] = [
    [undefined, t("all"), all], ...STATUSES.map((s): [Status, string, number] => [s, t(`status_${s}`), totals[s]]),
  ];
  return (
    <Page title={t("nav_members")}>
      <nav className="flex flex-wrap gap-2">
        {tabs.map(([value, label, total]) => (
          <Link key={label} href={href({ status: value })} aria-current={value === status ? "page" : undefined}
            className={value === status ? "btn" : "btn btn-quiet"}>
            {label}&nbsp;<span className="tabular-nums">({total})</span>
          </Link>
        ))}
      </nav>
      <form action="/admin" className="flex flex-wrap gap-2">
        {status && <input type="hidden" name="status" value={status} />}
        <input type="search" name="q" defaultValue={query} maxLength={80} aria-label={t("admin_search")}
          placeholder={t("admin_search")} className="input min-w-56 flex-1" />
        <button className="btn">{t("search")}</button>
      </form>
      {result.rows.length === 0 ? <p className="panel">{t("admin_none")}</p> : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl bg-white">
          {result.rows.map((m) => (
            <li key={m.id}>
              <Link href={`/admin/members/${m.id}`} className="flex flex-wrap items-center gap-4 p-4 text-ink no-underline -outline-offset-3 hover:bg-mist">
                <Avatar userId={m.id} name={m.fullName} photoAt={m.photoAt} size="size-14 rounded-lg" />
                <span className="min-w-40 flex-1">
                  <strong className="block text-lg leading-snug">{m.fullName}</strong>
                  <span className="text-muted">{m.mobile}{m.city && `, ${lang === "gu" ? m.city.nameGu : m.city.nameEn}`}</span>
                </span>
                <span className="hint">{t("admin_registered")}: {date.format(m.createdAt)}</span>
                <StatusBadge status={m.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Pager page={result.page} pages={result.pages} href={(page) => href({ status, page })} />
    </Page>
  );
}
